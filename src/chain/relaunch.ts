import { launchErrorOf, type LaunchErrorKind } from '../sessions/launch-error.js'
import type { ApiErrorKind, FeedLine } from '../sessions/feed.js'
import { isFixName } from './fix.js'
import { isLaunch } from './launches.js'
import type { ActiveChain, CurrentTask, LaunchEntry, RelaunchCause } from './model.js'
import type { StepHost } from './step.js'

/** `why` — a new session is due in place of this one, for this reason. */
export interface FailedLaunch {
  kind: LaunchErrorKind
  why?: RelaunchCause
}

export interface FailedLaunchDeps {
  view(task: string, sessionId: string): { apiErrorKind: ApiErrorKind | null; apiErrorAt?: string; feed: readonly FeedLine[] } | undefined
  entries(): readonly LaunchEntry[]
  /** What a new session of the task would run on now (`launchSignature`). */
  signature(project: string, task: string): string
  /** The task's account is one GitHub can refuse Copilot to, and nothing says it does now. */
  answers(project: string, task: string): boolean
}

/** Whether the entry is a session's start: a launch or a handover, not a way on in the same session. */
export const startsSession = (entry: LaunchEntry): boolean =>
  isLaunch(entry) && entry.reason !== 'answer' && entry.reason !== 'resume' && entry.previous !== entry.sessionId

/** The launch a session was started on, followed back over its resumes; `retried` — it is the one try after a recovery. */
function startedOn(entries: readonly LaunchEntry[], sessionId: string): { run?: string; retried: boolean } {
  const seen = new Set<string>()
  let id: string | undefined = sessionId
  while (id !== undefined && !seen.has(id)) {
    seen.add(id)
    const own: LaunchEntry[] = entries.filter((entry) => entry.sessionId === id)
    const started = own.findLast((entry) => entry.run !== undefined)
    if (started !== undefined) return { run: started.run!, retried: started.cause === 'recovered' }
    id = own.findLast((entry) => entry.previous !== undefined && entry.previous !== id)?.previous
  }
  return { retried: false }
}

/**
 * The failed launch of a session and whether a new one is due: the task's launch is another now, at whatever level, or
 * — once — the same account answers again (Copilot turned on). A session whose entry names no launch (started before
 * it was kept) goes by the one seen at its first failure.
 */
export function failedLaunches(deps: FailedLaunchDeps): (project: string, task: string, sessionId: string) => FailedLaunch | undefined {
  const first = new Map<string, string>()
  return (project, task, sessionId) => {
    const view = deps.view(task, sessionId)
    const kind = view === undefined ? undefined : launchErrorOf(view)
    if (kind === undefined) return undefined
    const now = deps.signature(project, task)
    const { run, retried } = startedOn(deps.entries(), sessionId)
    if (run === undefined && !first.has(sessionId)) first.set(sessionId, now)
    if ((run ?? first.get(sessionId)) !== now) return { kind, why: 'relaunch' }
    return kind === 'plan' && !retried && deps.answers(project, task) ? { kind, why: 'recovered' } : { kind }
  }
}

/**
 * Invariant 1, exception 19 (`docs/chain/exceptions.md`): the current session stands on a failed launch and a new one is
 * due — the chain hands the task over by itself, once the new launch may start. `true` — the session is not followed
 * on: it was replaced, or waits for its replacement.
 */
export async function followRelaunch(host: StepHost, chain: ActiveChain, current: CurrentTask): Promise<boolean> {
  const { deps, handovers, pauses, placement } = host
  const { task, sessionId } = current
  if (sessionId === null || current.starting !== undefined || deps.machine.midTurn(task)) return false
  const why = deps.failedLaunch?.(chain.project, task, sessionId)?.why
  if (why === undefined) return false
  // A run set a moment ago may not have reached the machine: the new session would start on the older one (BTN-1914).
  if (deps.machine.runsUnread?.(chain.project, task) === true) return true
  const blocked = pauses.block(chain.project, task, placement.machineOf(chain))
  if (blocked !== undefined) {
    host.halt(chain, blocked, true)
    return true
  }
  if (pauses.waits(chain, task, isFixName(task))) return true
  const session = deps.machine.handoff(task)
  if (session?.sessionId !== sessionId) return true
  delete chain.limitUntil
  delete chain.modelWeek
  delete chain.limitsWait
  await handovers.handOverCurrent(chain, current, session, why)
  return true
}
