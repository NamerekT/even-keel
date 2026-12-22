import type { TabChannel, TabSink, TabTarget } from '../browser/live.js'
import { handoffsOf } from '../chain/launches.js'
import type { LaunchEntry } from '../chain/model.js'
import { isChatSession } from '../chats/model.js'
import { API_VERSION } from '../link/protocol.js'
import type { MachineAbout } from '../link/view.js'
import { fail } from '../notice/notice.js'
import type { SessionView } from '../state.js'
import type { WatchedTab } from './tab-watches.js'

export interface TabPlaceDeps {
  launches: LaunchEntry[]
  sessions: () => readonly Pick<SessionView, 'task' | 'sessionId'>[]
  /** The project of the chat whose session it is. */
  chatProject: (sessionId: string) => Promise<string | undefined>
  /** The task is closed: its chat takes no message (`answerSession`), its tabs no input. */
  closed: (project: string, task: string) => Promise<boolean>
  own: () => string
  /** The machine the session is or was on; `undefined` — none known. */
  machineOf: (sessionId: string) => Promise<string | undefined>
  watchOwn: (tab: TabTarget, sink: TabSink) => Promise<TabChannel>
  elsewhere: {
    connected(machine: string): boolean
    record(machine: string): Promise<{ name: string; about: MachineAbout | null } | undefined>
    watchTab(machine: string, tab: TabTarget, sink: TabSink): Promise<TabChannel>
  }
}

/**
 * Where a session's tab is and how to open its picture (BTN-2208): only for a session whose chat takes a message, the
 * one of a task not closed or of a project chat. Throws why not.
 */
export async function tabPlace(deps: TabPlaceDeps, sessionId: string, name: string): Promise<WatchedTab> {
  const tab = await targetOf(deps, sessionId, name)
  const own = deps.own()
  const machine = (await deps.machineOf(sessionId)) ?? own
  const key = JSON.stringify([machine, tab.project, tab.task ?? null, tab.chat ?? null, name])
  if (machine === own) return { key, name, open: (sink) => deps.watchOwn(tab, sink) }
  if (!deps.elsewhere.connected(machine)) {
    const record = await deps.elsewhere.record(machine)
    const api = record?.about?.api
    throw fail(api !== undefined && api !== API_VERSION ? 'browser.machineOld' : 'browser.machineOffline', { name: record?.name ?? machine })
  }
  return { key, name, open: (sink) => deps.elsewhere.watchTab(machine, tab, sink) }
}

async function targetOf(deps: TabPlaceDeps, sessionId: string, name: string): Promise<TabTarget> {
  const run = handoffsOf(deps.launches, sessionId)
  if (run !== undefined) {
    if (await deps.closed(run.project, run.task)) throw fail('answer.closed', { task: run.task })
    return { project: run.project, task: run.task, name }
  }
  const views = deps.sessions()
  const chat = isChatSession(views, sessionId) ? views.find((view) => view.sessionId === sessionId)?.task : undefined
  const project = chat === undefined ? undefined : await deps.chatProject(sessionId)
  if (chat === undefined || project === undefined) throw fail('browser.noSession', {})
  return { project, chat, name }
}
