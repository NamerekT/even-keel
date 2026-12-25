import type { AccountEntry } from '../account/model.js'
import type { LaunchEntry } from '../chain/model.js'
import { stopOf, stopsOf } from '../event-log/stops.js'
import { needsReply } from '../sessions/needs-reply.js'
import { pushTextOf } from '../sessions/push.js'
import type { EvenKeelState, SessionView } from '../state.js'
import { isOpen } from '../tracker/model.js'
import { accountIdOf } from './limits.js'
import type { ReportWait } from './model.js'
import type { Look } from './reporter.js'

/** What of the hub's state the reports read. */
export type LookState = Pick<EvenKeelState, 'sessions' | 'tasks' | 'trackers' | 'unattended'> & { chain: Pick<EvenKeelState['chain'], 'active' | 'landings' | 'skipped'> }

/** Who of the project waits for a person now, each task once: its chains' sessions, then the skipped, then the tracker's questions. */
export function reportWaits(state: LookState, project: string, now: Date): ReportWait[] {
  const tasks = state.tasks.filter((task) => task.project === project)
  const found = new Map<string, ReportWait>()
  const add = (task: string, why: ReportWait['why'], text: string | null, chat: boolean) => {
    if (!found.has(task)) found.set(task, { task, title: tasks.find(({ id }) => id === task)?.title ?? task, why, text: text === '' ? null : text, chat })
  }
  const stops = stopsOf(state, now).told
  for (const { project: of, current } of state.chain.active) {
    if (of !== project || current === null) continue
    const session = state.sessions.find(({ sessionId }) => sessionId === current.sessionId)
    const stop = stops.find((each) => each.project === project && each.task === current.task)
    if (session !== undefined && needsReply(session)) add(current.task, 'asks', askedOf(session), true)
    else if (stop !== undefined) add(current.task, 'asks', stop.stop.text, true)
  }
  for (const task of state.chain.skipped[project] ?? []) {
    const session = state.sessions.find((each) => each.task === task && each.lamp !== 'finished')
    if (session !== undefined && (needsReply(session) || stopOf(session) !== null)) add(task, 'skipped', askedOf(session), true)
  }
  for (const task of tasks) if (task.question && isOpen(task.status)) add(task.id, 'question', null, false)
  return [...found.values()]
}

const askedOf = (session: SessionView): string | null => {
  const asked = session.ask?.questions[0]?.question
  return asked === undefined ? (stopOf(session)?.text ?? null) : pushTextOf(asked)
}

/**
 * The working sessions the chains launched, by their project; one asleep until its own alarm does nothing now
 * (BTN-2462), and what a machine off the link last said of its own is not now.
 */
export function workingNow(sessions: readonly SessionView[], launches: readonly LaunchEntry[], machineOf: (session: string) => string, away: ReadonlySet<string>): Look['working'] {
  return sessions.flatMap((session) => {
    if (session.lamp !== 'working' || session.wake !== undefined) return []
    const launch = launches.findLast(({ sessionId }) => sessionId === session.sessionId || sessionId === session.copyOf)
    const machine = machineOf(session.sessionId)
    return launch === undefined || away.has(machine) ? [] : [{ project: launch.project, task: launch.task, machine }]
  })
}

export interface WaitSources {
  /** `''` — the hub's own. */
  machineOf(lane: string | undefined): string
  accounts(machine: string): readonly AccountEntry[]
  /** The account folder the project's next session would start on. */
  choice(project: string, task: string | undefined): string
}

/** The chains that stand on an account's limit, or on a model's own week, each with the account. */
export function limitWaits(state: LookState, sources: WaitSources): Look['waiting'] {
  return state.chain.active.flatMap(({ project, machine: lane, paused, limitUntil, modelWeek, current }) => {
    if (paused || (limitUntil === undefined && modelWeek === undefined)) return []
    const machine = sources.machineOf(lane)
    const accounts = sources.accounts(machine)
    const session = state.sessions.find(({ sessionId }) => sessionId === current?.sessionId)
    const own = session?.account == null ? undefined : accounts.find(({ agent, status }) => agent === session.agent && status?.email === session.account)
    const entry = own ?? accounts.find(({ key }) => key === sources.choice(project, current?.task))
    // An account nobody can name still made the chain wait: the project's own count has it.
    return [{ project, machine, account: entry === undefined ? '' : accountIdOf(entry) }]
  })
}
