import type { LaunchEntry } from '../chain/model.js'
import type { Feed } from '../sessions/transcript.js'
import { NoticeError } from '../notice/notice.js'
import { refusalText, type TasksScope } from '../taskmcp/calls.js'
import type { ArchivedFeed } from './archive.js'
import { answerOf, ownLines, type LogbookQuery } from './feed.js'
import { LogbookRefused, type LogbookAnswer, type LogbookFeed, type LogbookSession, type LogbookSource } from './server.js'

/** The project and machine of the chat whose session it is. */
export interface ChatOfSession {
  project: string
  machine?: string
}

export interface HubLogbookDeps {
  launches: () => readonly LaunchEntry[]
  chatOf: (sessionId: string) => Promise<ChatOfSession | undefined>
  /** The sessions of a chat and its renewals, oldest first; empty — no such chat of the project. */
  chatSessions: (project: string, chat: string) => Promise<LogbookSession[]>
  /** The hub's reads on the machine of the session (`sessionTranscripts`): one away throws its notice. */
  record: (sessionId: string) => Promise<{ workdir?: string | null } | undefined>
  feed: (sessionId: string) => Promise<Feed | undefined>
  /** A query with extras answered on the session's machine (`transcript.logbook`); `undefined` — no such session there. */
  logbook: (sessionId: string, query: LogbookQuery) => Promise<string | undefined>
  /** The project whose folder on the hub holds `folder`; `undefined` — none. */
  projectOfFolder: (folder: string) => string | undefined
  /** The machine that holds or ran the session; `undefined` — the own one. */
  machineOf: (sessionId: string) => string | undefined
  nameOf: (machine: string | undefined) => Promise<string>
  accountOf: (sessionId: string, at: string) => string | undefined
  /** Tally's copy of the session's records (BTN-1782), for a machine off the link; `undefined` — stats off or none kept. */
  archive?: (sessionId: string, results: boolean) => Promise<ArchivedFeed | undefined>
  /** A read made without the session's machine; `true` — the caller is told once the machine is back (`LogbookWatch`). */
  missed?: (scope: TasksScope, sessionId: string, machine: string, name: string) => boolean
  /** What is due to the caller now (`LogbookWatch.take`). */
  notices?: (scope: TasksScope) => string[]
}

export const unknownSession = (sessionId: string) =>
  new LogbookRefused(`Even Keel knows no session ${sessionId} of this project on the machines it reaches. sessions_list gives a task's sessions.`)

const TOLD = ' Even Keel tells you in the answer to a later call once the machine is back.'

/** The machine's name when the error is the notice of a session whose machine is off the link. */
function offlineName(error: unknown): string | undefined {
  return error instanceof NoticeError && error.notice.code === 'machines.transcriptOffline' ? error.notice.params.name : undefined
}

function archiveNote(name: string, last: string | null, told: boolean): string {
  const asOf = last === null ? '' : ` as of ${last.slice(0, 16).replace('T', ' ')} UTC`
  return `\n\nMachine ${name} is not connected to the hub now: these lines are Tally's copy${asOf}, the minutes after it may be missing, and a text over 2000 characters is cut.${told ? TOLD : ''}`
}

const asksSubagents = (query: LogbookQuery): boolean => (query.tool === 'find' ? query.subagents : query.subagent !== undefined)

/**
 * The logbook's source in the hub (BTN-1781): a session is the project's by the launch journal, its chats or its folder
 * on the hub, and is read on its machine through the link.
 */
export function hubLogbook(deps: HubLogbookDeps): LogbookSource {
  /** The session's chat when it is the project's by one; a refusal when the session is not the project's. */
  const checked = async (project: string, sessionId: string): Promise<ChatOfSession | undefined> => {
    if (deps.launches().some((entry) => entry.sessionId === sessionId && entry.project === project)) return undefined
    const chat = await deps.chatOf(sessionId)
    if (chat?.project === project) return chat
    // Another project's session is refused before its folder is read: a machine away must not tell it exists.
    if (chat !== undefined || deps.launches().some((entry) => entry.sessionId === sessionId)) throw unknownSession(sessionId)
    const record = await deps.record(sessionId)
    const workdir = record?.workdir
    if (typeof workdir !== 'string' || workdir === '' || deps.projectOfFolder(workdir) !== project) throw unknownSession(sessionId)
    return undefined
  }
  /**
   * A read whose machine is off the link (BTN-1782): Tally's copy of the session, the caller watched for the machine's
   * return. `proven` — the session is the project's already; else the copy's folder must be the project's.
   */
  const fromArchive = async (
    error: unknown,
    read: { project: string; sessionId: string; scope: TasksScope; chat: ChatOfSession | undefined; proven: boolean; query?: LogbookQuery },
  ): Promise<LogbookFeed & { note: string }> => {
    const name = offlineName(error)
    if (name === undefined) throw error
    const { project, sessionId } = read
    const subagents = read.query !== undefined && asksSubagents(read.query)
    const archived = subagents ? undefined : await deps.archive?.(sessionId, read.query?.results === true).catch(() => undefined)
    if (!read.proven && archived !== undefined && (archived.workdir === null || deps.projectOfFolder(archived.workdir) !== project)) throw unknownSession(sessionId)
    const machine = deps.machineOf(sessionId) ?? read.chat?.machine
    const told = machine !== undefined && deps.missed?.(read.scope, sessionId, machine, name) === true
    const offline = refusalText(error)
    if (subagents) throw new LogbookRefused(`${offline}. Subagents are read only on the session's machine.${told ? TOLD : ''}`)
    if (archived === undefined || archived.lines.length === 0) throw new LogbookRefused(`${offline}. Tally keeps no copy of it to read meanwhile.${told ? TOLD : ''}`)
    return { lines: archived.lines, machine: name, note: archiveNote(name, archived.last, told) }
  }
  return {
    feed: async (project: string, sessionId: string, scope: TasksScope): Promise<LogbookFeed> => {
      let chat: ChatOfSession | undefined
      let proven = false
      try {
        chat = await checked(project, sessionId)
        proven = true
        const feed = await deps.feed(sessionId)
        if (feed === undefined) throw unknownSession(sessionId)
        return { lines: ownLines(feed.lines), machine: await deps.nameOf(deps.machineOf(sessionId) ?? chat?.machine) }
      } catch (error) {
        return fromArchive(error, { project, sessionId, scope, chat, proven })
      }
    },
    query: async (project, sessionId, scope, query): Promise<LogbookAnswer> => {
      let chat: ChatOfSession | undefined
      let proven = false
      try {
        chat = await checked(project, sessionId)
        proven = true
        const text = await deps.logbook(sessionId, query)
        if (text === undefined) throw unknownSession(sessionId)
        return { text, machine: await deps.nameOf(deps.machineOf(sessionId) ?? chat?.machine) }
      } catch (error) {
        const copy = await fromArchive(error, { project, sessionId, scope, chat, proven, query })
        return { text: `${copy.note}${answerOf(copy, query)}`, machine: copy.machine }
      }
    },
    notices: (scope) => deps.notices?.(scope) ?? [],
    sessions: async (project, of) => {
      if ('chat' in of) return deps.chatSessions(project, of.chat)
      const firsts: LaunchEntry[] = []
      const seen = new Set<string>()
      for (const entry of deps.launches()) {
        if (entry.project !== project || entry.task.toUpperCase() !== of.task.toUpperCase() || entry.sessionId === '' || seen.has(entry.sessionId)) continue
        seen.add(entry.sessionId)
        firsts.push(entry)
      }
      return Promise.all(
        firsts.map(async (entry, index): Promise<LogbookSession> => {
          const next = firsts[index + 1]
          const account = deps.accountOf(entry.sessionId, entry.at)
          const reason = [entry.reason ?? (index === 0 ? 'start' : undefined), entry.cause].filter((each) => each !== undefined).join(', ')
          return {
            sessionId: entry.sessionId,
            machine: await deps.nameOf(entry.machine ?? deps.machineOf(entry.sessionId)),
            ...(account === undefined ? {} : { account }),
            start: entry.at,
            ...(next === undefined ? {} : { end: next.at }),
            ...(reason === '' ? {} : { reason }),
          }
        }),
      )
    },
  }
}
