import type { TabChannel, TabSink, TabTarget } from '../browser/live.js'
import { handoffsOf } from '../chain/launches.js'
import type { LaunchEntry } from '../chain/model.js'
import { isChatSession } from '../chats/model.js'
import { API_VERSION } from '../link/protocol.js'
import type { MachineAbout } from '../link/view.js'
import { fail } from '../notice/notice.js'
import type { SessionView } from '../state.js'
import type { Cast } from '../browser/mirror-shape.js'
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
  watchOwn: (tab: TabTarget, sink: TabSink, cast?: Cast) => Promise<TabChannel>
  /** Whether the tab stands in a person's desktop app (BTN-2365). */
  inApp: (machine: string, tab: TabTarget) => boolean
  /** The way to it there for the device `viewer` (`Apps.tabFor`). */
  fromApp: (machine: string, tab: TabTarget, viewer: string | undefined) => { app: string; open: WatchedTab['open'] } | undefined
  elsewhere: {
    connected(machine: string): boolean
    record(machine: string): Promise<{ name: string; about: MachineAbout | null } | undefined>
    watchTab(machine: string, tab: TabTarget, sink: TabSink, cast?: Cast): Promise<TabChannel>
  }
}

/**
 * Where a session's tab is and how to open its picture (BTN-2208): only for a session whose chat takes a message, the
 * one of a task not closed or of a project chat. Throws why not. `viewer` — the device that looks.
 */
export async function tabPlace(deps: TabPlaceDeps, sessionId: string, name: string, viewer?: string): Promise<WatchedTab> {
  const { machine, tab } = await sessionPlace(deps, sessionId, name)
  const whose = [machine, tab.project, tab.task ?? null, tab.chat ?? null, name]
  if (deps.inApp(machine, tab)) {
    const there = deps.fromApp(machine, tab, viewer)
    if (there === undefined) throw fail('browser.inApp', { name })
    return { key: JSON.stringify([...whose, there.app]), name, app: true, open: there.open }
  }
  const key = JSON.stringify(whose)
  return { key, name, open: (sink, cast) => (machine === deps.own() ? deps.watchOwn(tab, sink, cast) : deps.elsewhere.watchTab(machine, tab, sink, cast)) }
}

/**
 * The machine of the session's browser, reachable or not, and the tab as that machine names it, of a closed task too:
 * for what waits for no answer of the machine (BTN-2623). Throws for a session Even Keel did not start.
 */
export async function tabOfSession(deps: TabPlaceDeps, sessionId: string, name: string): Promise<{ machine: string; tab: TabTarget }> {
  const tab = await whoseTab(deps, sessionId, name)
  return { machine: await machineFor(deps, sessionId), tab }
}

/** The machine of the session's browser, reachable now, and the tab as that machine names it. Throws why not, as `tabPlace`. */
export async function sessionPlace(deps: TabPlaceDeps, sessionId: string, name: string): Promise<{ machine: string; tab: TabTarget }> {
  const tab = await targetOf(deps, sessionId, name)
  const machine = await machineFor(deps, sessionId)
  if (machine !== deps.own() && !deps.elsewhere.connected(machine)) {
    const record = await deps.elsewhere.record(machine)
    const api = record?.about?.api
    throw fail(api !== undefined && api !== API_VERSION ? 'browser.machineOld' : 'browser.machineOffline', { name: record?.name ?? machine })
  }
  return { machine, tab }
}

/** Whose tab of the session `name` is; throws when its chat takes no message. */
export async function targetOf(deps: TabPlaceDeps, sessionId: string, name: string): Promise<TabTarget> {
  const tab = await whoseTab(deps, sessionId, name)
  if (tab.task !== undefined && (await deps.closed(tab.project, tab.task))) throw fail('answer.closed', { task: tab.task })
  return tab
}

const machineFor = async (deps: TabPlaceDeps, sessionId: string): Promise<string> => (await deps.machineOf(sessionId)) ?? deps.own()

async function whoseTab(deps: TabPlaceDeps, sessionId: string, name: string): Promise<TabTarget> {
  const run = handoffsOf(deps.launches, sessionId)
  if (run !== undefined) return { project: run.project, task: run.task, name }
  const views = deps.sessions()
  const chat = isChatSession(views, sessionId) ? views.find((view) => view.sessionId === sessionId)?.task : undefined
  const project = chat === undefined ? undefined : await deps.chatProject(sessionId)
  if (chat === undefined || project === undefined) throw fail('browser.noSession', {})
  return { project, chat, name }
}
