import type { Mail, SessionMail } from '../../../src/sessions/mail.js'
import { recoverMail, rememberUpload } from './mailRecovery.js'
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { notice, noticeOf, type Notice } from '../../../src/notice/notice.js'
import { whilePressed } from '../live/press.js'
import { draftKey, draftOfCopy, isBlank, readDraft, withBlocks, writeDraft, type Draft, type SavedDraft } from './chatDraft.js'
import { draftCopyOf, keepDraftCopy } from './draftText.js'
import { inMemory, overLimit, unreadable, withinLimit } from './fileCopy.js'
import { distinctNames } from './chatFiles.js'
import { markSent } from './openedFiles.js'
import { isBeside, messageText, shotsOf, type ReplyBlock } from './replyBlocks.js'

export interface DraftOwner {
  project: string
  task: string
}

/** What came of files given to the draft. */
export interface Attached {
  added: File[]
  unread: string[]
}

const open = new Map<string, ChatDraft>()
const empty: Draft = { text: '', files: [] }

/** `crypto.randomUUID` needs a secure page, and the page may be served over plain HTTP on a local network. */
const newSendId = (): string => Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) => byte.toString(16).padStart(2, '0')).join('')

const NO_BLOCKS: ReplyBlock[] = []

type Post = (message: Draft, sendId: string) => Promise<unknown>
const same = (text: string) => text

/** The draft's message as it goes out: its text with the reply blocks under it. */
const wordsOf = (draft: Draft): string => messageText(draft.text, draft.blocks ?? NO_BLOCKS)

/** The files that go with it: the field's own and the pictures of the places. */
const outgoingOf = (files: File[], blocks: readonly ReplyBlock[]): File[] => {
  const shots = shotsOf(blocks)
  return shots.length === 0 ? files : [...files, ...shots]
}

const sameMessage = (a: Draft, b: Draft): boolean =>
  wordsOf(a).trim() === wordsOf(b).trim() && a.files.length === b.files.length && a.files.every((file, index) => file === b.files[index])

/** Shared by windows of the same chat, including the time a request spends without a window. */
class ChatDraft {
  private state = { draft: empty, sending: false }
  private listeners = new Set<() => void>()
  private timer?: ReturnType<typeof setTimeout>
  private loading?: Promise<void>
  private loaded = false
  private dirty = false
  /** Epoch ms of the draft's last change. */
  private at = 0
  /** Being moved: a window opened meanwhile must get this one, not a copy read before the move is written. */
  private moving = false
  /** The last send the service did not answer, and the notice it put over the field. */
  private unsure?: { message: Draft; failure: Notice; sendId: string }

  constructor(private key: string, private task: string, private session: string) {
    const copy = draftCopyOf(key)
    if (copy === null) return
    this.at = copy.at
    this.state = { draft: draftOfCopy(copy, null), sending: false }
  }

  snapshot = () => this.state

  subscribe = (listener: () => void) => {
    open.set(this.key, this)
    if (!this.listeners.size) {
      window.addEventListener('pagehide', this.flush)
      document.addEventListener('visibilitychange', this.flush)
    }
    this.listeners.add(listener)
    void this.load()
    return () => {
      this.listeners.delete(listener)
      if (!this.listeners.size) {
        window.removeEventListener('pagehide', this.flush)
        document.removeEventListener('visibilitychange', this.flush)
        void this.flush()
      }
      this.release()
    }
  }

  private load(): Promise<void> {
    // A failed read is not an empty draft: the field stays on the copy it opened with.
    return this.loading ??= readDraft(this.key, this.task, this.session).then(this.take, () => {}).then(() => {
      this.loaded = true
      void this.flush()
      this.release()
    })
  }

  /** The draft read from the database, unless something was typed meanwhile or the copy is newer. */
  private take = (found: SavedDraft | null) => {
    if (this.dirty) return
    const copy = draftCopyOf(this.key)
    if (copy !== null && (found === null || copy.at > found.savedAt)) {
      this.at = copy.at
      this.dirty = true
      this.update(draftOfCopy(copy, found))
    } else if (found !== null) {
      const { savedAt, ...draft } = found
      this.at = savedAt
      this.update(draft)
    } else if (this.state.draft !== empty) this.update(empty)
  }

  private release() {
    if (this.loaded && !this.listeners.size && !this.state.sending && !this.moving && open.get(this.key) === this) open.delete(this.key)
  }

  private update(draft: Draft, sending = this.state.sending) {
    this.state = { draft, sending }
    for (const listener of this.listeners) listener()
  }

  /** A change of the draft: its copy is kept at once, the draft itself by the next `flush`. */
  private change(draft: Draft, sending = this.state.sending) {
    this.dirty = true
    // Later than the change before even within one millisecond or after the clock went back.
    this.at = Math.max(Date.now(), this.at + 1)
    keepDraftCopy({
      key: this.key, task: this.task, text: draft.text, blocks: draft.blocks, files: draft.files.map((file) => file.name),
      failure: draft.failure, restored: draft.recovery?.restored, at: this.at,
    })
    this.update(draft, sending)
  }

  /** Writes what changed; `false` — the browser did not keep it. */
  private flush = async (): Promise<boolean> => {
    clearTimeout(this.timer)
    if (!this.loaded || !this.dirty) return true
    this.dirty = false
    return writeDraft(this.key, this.task, this.state.draft, this.at)
  }

  private edit(draft: Draft) {
    const was = this.state.draft
    const shots = shotsOf(was.blocks ?? NO_BLOCKS)
    const files = draft.files !== was.files || shotsOf(draft.blocks ?? NO_BLOCKS).some((shot) => !shots.includes(shot))
    this.change(draft)
    clearTimeout(this.timer)
    // The copy holds no files and no pictures: a change of them does not wait.
    if (files) void this.flush()
    else this.timer = setTimeout(this.flush, 400)
  }

  setText = (text: string) => this.edit({ ...this.state.draft, text })
  private setBlocks(blocks: ReplyBlock[]) {
    const { blocks: _, ...rest } = this.state.draft
    this.edit({ ...rest, ...withBlocks(blocks) })
  }
  /** Adds the reply block, or puts it in the place of the one with its id. */
  keepBlock = (block: ReplyBlock) => {
    const now = this.state.draft.blocks ?? NO_BLOCKS
    this.setBlocks(now.some((each) => each.id === block.id) ? now.map((each) => (each.id === block.id ? block : each)) : [...now, block])
  }
  dropBlock = (id: string) => this.setBlocks((this.state.draft.blocks ?? NO_BLOCKS).filter((each) => each.id !== id))
  setFiles = (change: (now: File[]) => File[]) => this.edit({ ...this.state.draft, files: change(this.state.draft.files) })
  /**
   * `more` joins the draft as copies in memory (`inMemory`); one the browser cannot read, or over what a message takes
   * (`withinLimit`), is named over the field instead. A name the page gave after a moment does not repeat one already in
   * the field (`distinctNames`). Answers with the draft's own copies and the names of those not read.
   */
  attach = async (more: File[]): Promise<Attached> => {
    const held = outgoingOf(this.state.draft.files, this.state.draft.blocks ?? NO_BLOCKS).reduce((sum, file) => sum + file.size, 0)
    const { fits, over } = withinLimit(held, more)
    const { files, unread } = await inMemory(fits)
    const { failure, ...rest } = this.state.draft
    // A new attach answers the last refusal of a file: that one goes.
    const kept = failure?.code === 'file.unreadable' || failure?.code === 'file.gone' || failure?.code === 'file.overLimit' ? rest : this.state.draft
    const added = distinctNames(files, kept.files.map((file) => file.name))
    const refused = over.length > 0 ? overLimit(over).notice : unread.length > 0 ? unreadable(unread) : undefined
    this.edit({ ...kept, files: [...kept.files, ...added], ...(refused !== undefined && { failure: refused }) })
    return { added, unread }
  }
  /** A file that did not come to the field at all, said over it. */
  refuse = (failure: Notice) => this.edit({ ...this.state.draft, failure })
  /** The refusal of the last send is closed; the text it put back stays. */
  dismissFailure = () => {
    const { failure, ...rest } = this.state.draft
    if (failure !== undefined) this.edit(rest)
  }

  /**
   * Hands the text, the reply blocks and the files over to `next`, and only once `next` is written forgets them here. The files sent to
   * the old session (`recovery`) stay with it, and so does the refusal of its last send unless `refused` asks for it.
   */
  moveTo = async (next: ChatDraft, refused = false) => {
    for (const each of [this, next]) {
      open.set(each.key, each)
      each.moving = true
    }
    await Promise.all([this.load(), next.load()])
    const { text, blocks = NO_BLOCKS, files, recovery } = this.state.draft
    const failure = refused ? this.state.draft.failure : undefined
    if (!isBlank(this.state.draft) || failure !== undefined) {
      const own = next.state.draft
      // Not `edit`: it writes a change of the files itself, and the answer of that write decides here.
      next.change({ ...own, text: [text, own.text].filter(Boolean).join('\n\n'), ...withBlocks([...blocks, ...(own.blocks ?? NO_BLOCKS)]), files: [...files, ...own.files], ...(failure !== undefined && { failure }) })
      if (await next.flush()) {
        this.change(recovery ? { ...empty, recovery } : empty)
        await this.flush()
      }
    }
    for (const each of [this, next]) {
      each.moving = false
      each.release()
    }
  }

  settle = async (session: string, mail: Mail[]) => {
    await this.loading
    const draft = recoverMail(this.state.draft, session, mail)
    if (draft !== this.state.draft) {
      this.edit(draft)
      void this.flush()
    }
  }

  /**
   * For the last send that failed without an answer from the service (BTN-1847): what takes it out of the field again
   * once the chat shows it reached the session — its text at the field's head, its reply blocks, its files and its notice.
   */
  landing = (): (() => void) | undefined => {
    const lost = this.unsure
    if (lost === undefined) return undefined
    let done = false
    return () => {
      if (done) return
      done = true
      if (this.unsure === lost) this.unsure = undefined
      const { failure, blocks = NO_BLOCKS, ...rest } = this.state.draft
      const head = lost.message.text
      const text = head !== '' && rest.text.startsWith(head) ? rest.text.slice(head.length).replace(/^\n\n/, '') : rest.text
      const files = rest.files.filter(file => !lost.message.files.includes(file))
      const left = blocks.filter((block) => !lost.message.blocks?.includes(block))
      this.edit({ ...rest, text, files, ...withBlocks(left), ...(failure !== undefined && failure !== lost.failure && { failure }) })
      void this.flush()
    }
  }

  /**
   * Sends the draft through `post`, its reply blocks joined to the text and their pictures to the files, with an id of the
   * send; the field is empty meanwhile. The same message sent again
   * after the service did not answer keeps the id, so the service does not deliver it twice (BTN-1847). `keep` sends
   * an empty message and leaves the draft as it is: the answer of a question card, given while the field is hidden.
   * `finish` adds what the page says to the agent itself (`openTabNote`), never to the draft.
   */
  send = async (post: Post, mailbox?: { session: string; mail: Mail[] }, keep = false, finish: (text: string) => string = same): Promise<boolean> => {
    if (this.state.sending) return false
    const message = keep ? empty : this.state.draft
    const repeat = this.unsure !== undefined && sameMessage(this.unsure.message, message) ? this.unsure.sendId : undefined
    const sendId = repeat ?? newSendId()
    this.unsure = undefined
    markSent(message.files, true)
    const sent = { text: keep ? '' : finish(wordsOf(message)), files: outgoingOf(message.files, message.blocks ?? NO_BLOCKS) }
    if (keep) this.update(this.state.draft, true)
    else {
      const remembers = message.files.length > 0 || message.blocks?.some(isBeside)
      const recovery = mailbox && remembers ? rememberUpload(message, mailbox.session, mailbox.mail, sent) : message.recovery
      this.change(recovery ? { ...empty, recovery } : empty, true)
      void this.flush()
    }
    try {
      await post({ ...message, ...sent }, sendId)
      this.update(this.state.draft, false)
      return true
    } catch (reason) {
      markSent(message.files, false)
      const next = this.state.draft
      const unanswered = noticeOf(reason).code === 'request.noAnswer'
      const failure = unanswered ? notice('chats.noAnswer', {}) : noticeOf(reason)
      this.unsure = unanswered ? { message, failure, sendId } : undefined
      if (keep) {
        this.change({ ...next, failure }, false)
        void this.flush()
        return false
      }
      this.change({
        text: [message.text, next.text].filter(Boolean).join('\n\n'),
        ...withBlocks([...(message.blocks ?? NO_BLOCKS), ...(next.blocks ?? NO_BLOCKS)]),
        files: [...message.files, ...next.files],
        ...(next.recovery && { recovery: {
          ...next.recovery, uploads: next.recovery.uploads.filter(each => each.files !== sent.files),
        } }),
        failure,
      }, false)
      void this.flush()
      return false
    } finally {
      this.release()
    }
  }
}

const draftOf = ({ project, task }: DraftOwner, session: string): ChatDraft => {
  const key = draftKey(project, task)
  return open.get(key) ?? new ChatDraft(key, task, session)
}

/**
 * The unsent draft of a chat that goes on in another one: call it before the new chat's window opens (EKR-235).
 * `refused` takes the refusal over the field along, for a message that goes again there (BTN-2830).
 */
export const moveDraft = (from: DraftOwner, to: DraftOwner, refused = false): Promise<void> => draftOf(from, from.task).moveTo(draftOf(to, to.task), refused)

export function useChatDraft({ project, task }: DraftOwner, session: string, mailbox?: SessionMail) {
  // The session only locates a legacy draft on first open. A handoff keeps the same owner.
  const entry = useMemo(() => draftOf({ project, task }, session), [project, task])
  const { draft, sending } = useSyncExternalStore(entry.subscribe, entry.snapshot, entry.snapshot)
  useEffect(() => {
    if (mailbox?.mail.length) void entry.settle(session, mailbox.mail)
  }, [entry, session, mailbox?.mail])
  const blocks = draft.blocks ?? NO_BLOCKS
  const message = useMemo(() => messageText(draft.text, blocks), [draft.text, blocks])
  const outgoing = useMemo(() => outgoingOf(draft.files, blocks), [draft.files, blocks])
  return { ...draft, blocks, message, outgoing, sending, setText: entry.setText, keepBlock: entry.keepBlock, dropBlock: entry.dropBlock, setFiles: entry.setFiles, attach: entry.attach, refuse: entry.refuse, dismissFailure: entry.dismissFailure, landing: entry.landing, send: (post: Post, mailing = false, keep = false, finish?: (text: string) => string) =>
    whilePressed(() => entry.send(post, mailing && mailbox ? { session, mail: mailbox.mail } : undefined, keep, finish)) }
}
