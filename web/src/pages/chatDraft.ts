import type { MailRecovery } from './mailRecovery.js'
import type { Notice } from '../../../src/notice/notice.js'
import { draftCopies, draftCopyOf, dropDraftCopy, keepDraftCopy, type DraftCopy } from './draftText.js'
import { inMemory } from './fileCopy.js'
import { blocksOf, shotsOf, withShots, type ReplyBlock } from './replyBlocks.js'

/** What the composer keeps of an unsent reply; the picks of an open question are not part of it. */
export interface Draft {
  text: string
  /** The replies to selected text and the remarks to places of a page gathered over the field (BTN-2218); absent — none. */
  blocks?: ReplyBlock[]
  files: File[]
  recovery?: MailRecovery
  failure?: Notice
}

/** A draft as it was read: `savedAt` — epoch ms of its last change. */
export interface SavedDraft extends Draft {
  savedAt: number
}

/** A draft of a task's chat: one for all its sessions, so it outlives a handoff and the task's close. */
interface TaskDraft extends SavedDraft {
  /** `draftKey` of the task. */
  key: string
  /** The task's id, for pruning against the state; a project chat's id for its draft. */
  task: string
}

/** A draft kept by session before BTN-948; read once as a fallback and moved to its task. */
interface SessionDraft extends SavedDraft {
  sessionId: string
}

/** A draft of a task or a session the state does not know is kept this long: right after a start the service may not have read it yet. */
const UNKNOWN_GRACE_MS = 24 * 3_600_000

const DATABASE = 'even-keel'
const SESSION_STORE = 'chatDrafts'
const TASK_STORE = 'taskDrafts'

export function isBlank(draft: Draft): boolean {
  return draft.text.trim() === '' && draft.files.length === 0 && !draft.blocks?.length
}

/** The draft of a chain row: its project, since a task key is not unique across projects, and its id. */
export function draftKey(project: string, task: string): string {
  return `${project}\u0000${task}`
}

/** The sessions a chat may still be opened for: the live ones and every one a task has had. */
export function knownSessions(state: { sessions: { sessionId: string }[]; taskSessions: Record<string, { sessionId: string }[]> }): Set<string> {
  return new Set([...state.sessions.map((session) => session.sessionId), ...Object.values(state.taskSessions).flatMap((runs) => runs.map((run) => run.sessionId))])
}

/** The tasks whose chat may still be opened: those the state reads, closed ones too, and every one that had a session. */
export function knownTasks(state: { tasks: { id: string }[]; taskSessions: Record<string, unknown> }): Set<string> {
  return new Set([...state.tasks.map((task) => task.id), ...Object.keys(state.taskSessions)])
}

/** A draft's `blocks` field: none at all rather than an empty list. */
export const withBlocks = (blocks: readonly ReplyBlock[]): Pick<Draft, 'blocks'> => (blocks.length === 0 ? {} : { blocks: [...blocks] })

export function staleDrafts(saved: { id: string; savedAt: number }[], known: Set<string>, now: number): string[] {
  return saved.filter((draft) => !known.has(draft.id) && now - draft.savedAt > UNKNOWN_GRACE_MS).map((draft) => draft.id)
}

let opened: Promise<IDBDatabase> | null = null

/** The browser's IndexedDB keeps a `File` as it is, which `localStorage` cannot. */
function database(): Promise<IDBDatabase> {
  opened ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 2)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(SESSION_STORE)) db.createObjectStore(SESSION_STORE, { keyPath: 'sessionId' })
      if (!db.objectStoreNames.contains(TASK_STORE)) db.createObjectStore(TASK_STORE, { keyPath: 'key' })
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('cannot open IndexedDB'))
  }).catch((error: unknown) => {
    opened = null
    throw error
  })
  return opened
}

/** One request in its own transaction. A write counts once it is committed: a full disk fails there, after the request's success. */
async function within<T>(store: string, mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await database()
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(store, mode)
      const request = work(transaction.objectStore(store))
      const failed = () => reject(request.error ?? transaction.error ?? new Error('IndexedDB request failed'))
      request.onerror = failed
      transaction.onabort = failed
      transaction.oncomplete = () => resolve(request.result)
      // Without waiting for the request's answer: a page going away may never get it.
      if (mode === 'readwrite') transaction.commit?.()
    })
  } catch (error) {
    // A browser may drop the connection under a page in the background: the next request opens a new one.
    opened = null
    throw error
  }
}

/**
 * Copies in memory of files read from the database: WebKit drops the bytes of such a file with its record, and the next
 * write replaces the record. A file that cannot be read stays as it is, and the send names it.
 */
function detached(files: File[]): Promise<File[]> {
  return Promise.all(files.map(async (file) => (await inMemory([file])).files[0] ?? file))
}

async function detachedBlocks(stored: unknown): Promise<ReplyBlock[]> {
  const blocks = blocksOf(stored)
  return withShots(blocks, await detached(shotsOf(blocks))).blocks
}

async function detachedRecovery(recovery: MailRecovery): Promise<MailRecovery> {
  return { ...recovery, uploads: await Promise.all(recovery.uploads.map(async (upload) => ({ ...upload, files: await detached(upload.files) }))) }
}

/**
 * The draft of a task's chat, `null` without one; rejects where the browser cannot tell (a private window may refuse).
 * Without a task draft, the one kept by `sessionId` before drafts went by task is moved to the task.
 */
export async function readDraft(key: string, task: string, sessionId: string): Promise<SavedDraft | null> {
  const found = await within<TaskDraft | undefined>(TASK_STORE, 'readonly', (store) => store.get(key) as IDBRequest<TaskDraft | undefined>)
  if (found !== undefined)
    return { text: found.text, ...withBlocks(await detachedBlocks(found.blocks)), files: await detached(found.files), failure: found.failure, recovery: found.recovery && (await detachedRecovery(found.recovery)), savedAt: found.savedAt }
  const old = await within<SessionDraft | undefined>(SESSION_STORE, 'readonly', (store) => store.get(sessionId) as IDBRequest<SessionDraft | undefined>)
  if (old === undefined) return null
  const draft = { text: old.text, files: await detached(old.files) }
  if (await writeDraft(key, task, draft, old.savedAt)) await within(SESSION_STORE, 'readwrite', (store) => store.delete(sessionId)).catch(() => {})
  return { ...draft, savedAt: old.savedAt }
}

/**
 * Keeps the draft as changed at `savedAt`, or forgets it once it is blank — after a send too. `false` — the browser did
 * not take it: the draft then lives in its copy (`draftText.ts`), without the files.
 */
export async function writeDraft(key: string, task: string, draft: Draft, savedAt: number): Promise<boolean> {
  try {
    if (isBlank(draft) && !draft.failure && !draft.recovery) {
      await within(TASK_STORE, 'readwrite', (store) => store.delete(key))
      dropDraftCopy(key, savedAt)
    } else await within(TASK_STORE, 'readwrite', (store) => store.put({ key, task, ...draft, savedAt } satisfies TaskDraft))
    return true
  } catch {
    return false
  }
}

/** The draft of a copy newer than `saved`: all from the copy, the files it names and its places' pictures from what was saved. */
export function draftOfCopy(copy: DraftCopy, saved: Draft | null): Draft {
  const left = [...(saved?.files ?? [])]
  const files = copy.files.flatMap((name) => {
    const index = left.findIndex((file) => file.name === name)
    return index < 0 ? [] : left.splice(index, 1)
  })
  const uploads = saved?.recovery?.uploads ?? []
  const restored = copy.restored ?? []
  return {
    text: copy.text,
    ...withBlocks(withShots(blocksOf(copy.blocks), shotsOf(saved?.blocks ?? [])).blocks),
    files,
    ...(copy.failure !== undefined && { failure: copy.failure }),
    ...((uploads.length > 0 || restored.length > 0) && { recovery: { uploads, restored } }),
  }
}

/**
 * Forgets the drafts of tasks and project chats that are gone, and those still kept by a session that is gone. The
 * state does not hold the project chats, so an id it does not know is no reason to forget: `gone` asks the service.
 */
export async function pruneDrafts(tasks: Set<string>, sessions: Set<string>, gone: (id: string) => Promise<boolean>): Promise<void> {
  try {
    const now = Date.now()
    const byTask = await within<TaskDraft[]>(TASK_STORE, 'readonly', (store) => store.getAll() as IDBRequest<TaskDraft[]>)
    // A draft saved before there were copies gets one, so its chat too opens on the text at once (BTN-2128).
    for (const { key, task, text, blocks, files, failure, recovery, savedAt } of byTask)
      if (draftCopyOf(key) === null) keepDraftCopy({ key, task, text, blocks, files: files.map((file) => file.name), failure, restored: recovery?.restored, at: savedAt })
    const newest = new Map<string, { id: string; task: string; savedAt: number }>()
    for (const { key, task, savedAt } of [...byTask, ...draftCopies().map((copy) => ({ ...copy, savedAt: copy.at }))])
      if (savedAt > (newest.get(key)?.savedAt ?? -Infinity)) newest.set(key, { id: key, task, savedAt })
    const known = new Set([...newest.values()].filter((draft) => tasks.has(draft.task)).map((draft) => draft.id))
    for (const key of staleDrafts([...newest.values()], known, now)) {
      const { task, savedAt } = newest.get(key)!
      if (!(await gone(task))) continue
      await within(TASK_STORE, 'readwrite', (store) => store.delete(key))
      dropDraftCopy(key, savedAt)
    }
    const bySession = await within<SessionDraft[]>(SESSION_STORE, 'readonly', (store) => store.getAll() as IDBRequest<SessionDraft[]>)
    for (const sessionId of staleDrafts(bySession.map((draft) => ({ id: draft.sessionId, savedAt: draft.savedAt })), sessions, now))
      await within(SESSION_STORE, 'readwrite', (store) => store.delete(sessionId))
  } catch {
    // The same as a draft that cannot be written.
  }
}
