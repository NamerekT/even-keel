import type { LaunchEntry } from '../chain/model.js'
import type { Feed } from '../sessions/transcript.js'
import type { TasksScope } from '../taskmcp/calls.js'
import type { LogbookQuery } from './feed.js'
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
}

export const unknownSession = (sessionId: string) =>
  new LogbookRefused(`Even Keel knows no session ${sessionId} of this project on the machines it reaches. sessions_list gives a task's sessions.`)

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
  return {
    feed: async (project: string, sessionId: string, _scope: TasksScope): Promise<LogbookFeed> => {
      const chat = await checked(project, sessionId)
      const feed = await deps.feed(sessionId)
      if (feed === undefined) throw unknownSession(sessionId)
      return { lines: feed.lines, machine: await deps.nameOf(deps.machineOf(sessionId) ?? chat?.machine) }
    },
    query: async (project, sessionId, _scope, query): Promise<LogbookAnswer> => {
      const chat = await checked(project, sessionId)
      const text = await deps.logbook(sessionId, query)
      if (text === undefined) throw unknownSession(sessionId)
      return { text, machine: await deps.nameOf(deps.machineOf(sessionId) ?? chat?.machine) }
    },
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
