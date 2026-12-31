import { isFixName } from '../chain/fix.js'
import type { LaunchEntry } from '../chain/model.js'
import { notice } from '../notice/notice.js'
import { mergingTasks } from '../sessions/merging.js'
import { needsReply } from '../sessions/needs-reply.js'
import { pushTextOf } from '../sessions/push.js'
import type { EvenKeelState, SessionView } from '../state.js'
import type { TrackerView } from '../tracker/health.js'
import type { EventDraft } from './model.js'

/** How long a session rests before its stop is news: Even Keel takes a merge or hands the task over within it. */
export const STOP_QUIET_MS = 2 * 60_000

/**
 * Where a session's turn ended: `at` — its last line, the same however often it is read; `text` — what it said last;
 * `failed` — it stopped on an error, so nothing there is to answer (BTN-2731).
 */
export interface Stop {
  at: string
  text: string
  failed?: true
}

const failedOf = (session: Pick<SessionView, 'lamp' | 'apiError'>) => (session.lamp === 'error' || session.apiError != null ? { failed: true as const } : {})

export interface StopsInput {
  chain: Pick<EvenKeelState['chain'], 'active' | 'landings'>
  sessions: SessionView[]
  trackers: Pick<TrackerView, 'completionFailures'>[]
  unattended?: boolean
}

export interface StopsLook {
  /** The stops that wait for a person now. */
  told: { key: string; project: string; task: string; session: string; stop: Stop }[]
  /** The keys of every stop the chains' sessions rest at, told or not: one told before is not news again. */
  standing: string[]
  /** When (ms) the first stop still in its quiet minutes becomes news; `null` — none is. */
  due: number | null
}

/** The stop a session rests at; `null` — it works, is on the limit, has ended, or has said nothing yet. */
export function stopOf(session: Pick<SessionView, 'lamp' | 'feed' | 'apiError'>): Stop | null {
  const last = session.feed.at(-1)
  if (last === undefined || (session.lamp !== 'waiting' && session.lamp !== 'error')) return null
  return { at: last.at, text: lastWords(session), ...failedOf(session) }
}

/** How the last message of the session's turn begins, or the error it stopped on; empty — it said nothing. */
function lastWords(session: Pick<SessionView, 'feed' | 'apiError'>): string {
  const asked = session.feed.findLastIndex((line) => line.kind === 'prompt' || line.kind === 'answer')
  const said = session.feed.slice(asked + 1).findLast((line) => line.kind === 'text')
  return pushTextOf(session.apiError ?? said?.text ?? '')
}

/** What the entry of a skip reads of the task's session. */
export type SkippedSession = Pick<SessionView, 'lamp' | 'feed' | 'apiError' | 'ask'>

/**
 * The entry of a task unattended mode skipped (BTN-2139): its session waits for a person, and the chain went on.
 * `session` is absent where the hub has no view of it; then, or with the session ended, the entry names no stop.
 */
export function skipDraft({ project, task, sessionId }: Pick<LaunchEntry, 'project' | 'task' | 'sessionId'>, session?: SkippedSession): EventDraft {
  const stop = session === undefined ? null : stopOf(session)
  const asked = session?.ask?.questions[0]?.question
  const text = asked !== undefined ? pushTextOf(asked) : session === undefined ? '' : lastWords(session)
  // The question of an open card is what the session waits with, whatever its turn met before it.
  const failed = session === undefined || asked !== undefined ? {} : failedOf(session)
  const said = notice('eventLog.skipped', { task, session: sessionId, ...(stop !== null && { at: stop.at }), text, ...failed })
  return { level: 'warning', notice: said, place: { view: 'ask', project, task } }
}

/**
 * The sessions of the chains' current tasks that ended their turn and wait for a person (BTN-2137), with nothing else
 * that tells it: no question card, mark, limit, pause or merge being taken in. The same on every agent: most have no
 * question tool and ask in words.
 */
export function stopsOf(state: StopsInput, now: Date): StopsLook {
  const look: StopsLook = { told: [], standing: [], due: null }
  const merging = mergingTasks(state, now)
  const refused = refusedCloses(state.trackers)
  for (const chain of state.chain.active) {
    const current = chain.current
    if (current === null || current.sessionId === null) continue
    const session = state.sessions.find((each) => each.sessionId === current.sessionId)
    const stop = session === undefined ? null : stopOf(session)
    if (session === undefined || stop === null) continue
    const key = `stop|${session.sessionId}|${stop.at}`
    look.standing.push(key)
    if (chain.paused || chain.limitUntil !== undefined || chain.modelWeek !== undefined || current.limit?.acted === null) continue
    // A `CHANGE MACHINE:` line that moved nothing leaves the session to the person after all (BTN-2513).
    if (needsReply(session) || session.checkpoint || (session.marked === true && current.stays === undefined)) continue
    // A transient refusal is retried by the chain, a model's refusal holds it with an entry of its own.
    if (session.apiErrorKind === 'transient' || session.apiErrorKind === 'model') continue
    // Unattended, the chain skips the task itself and the skip has its entry (`skipDraft`); only a fix of main holds it until a person comes.
    if (state.unattended === true && !isFixName(current.task)) continue
    const moments = [session.lastActivityAt ?? session.startedAt, current.since, current.resumedAt].filter((at) => at != null)
    const news = Math.max(...moments.map((at) => Date.parse(at))) + STOP_QUIET_MS
    if (now.getTime() < news) {
      look.due = Math.min(look.due ?? news, news)
      continue
    }
    if (merging.has(current.task) || refused.has(current.task)) continue
    look.told.push({ key, project: chain.project, task: current.task, session: session.sessionId, stop })
  }
  return look
}

/** The tasks whose merge went in and whose close the tracker refused: the page tells of them by a banner. */
function refusedCloses(trackers: StopsInput['trackers']): ReadonlySet<string> {
  const failures = trackers.flatMap((tracker) => Object.values(tracker.completionFailures ?? {}).flat())
  return new Set(failures.flatMap((failure) => ('task' in failure.params ? [String(failure.params.task)] : [])))
}
