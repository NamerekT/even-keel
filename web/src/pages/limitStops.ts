import type { TaskSession } from '../../../src/chain/launches.js'
import type { LimitHold } from '../../../src/chain/relay.js'
import type { FeedEntry } from './toolGroups.js'

/** A stop Even Keel made on a spent allowance, as the chat shows it (EKR-246). */
export interface LimitStopMark {
  at: string
  /** Another session the work went on in; `null` — none yet, or the same one after a resume in place. */
  next: string | null
  /** The task still waits after this stop; `until` — the reset, `null` when it is not known. */
  wait: { until: string | null } | null
}

/** The stops of session `sessionId`, from the task's launch log rows; `hold` — what holds the task now. */
export function limitStops(runs: readonly TaskSession[] | undefined, sessionId: string, hold: LimitHold | null): LimitStopMark[] {
  const stops = runs?.find((run) => run.sessionId === sessionId)?.limitStops ?? []
  const waits = hold !== null && hold.acted === null && hold.overage?.stopped === true && hold.overage.session.sessionId === sessionId
  return stops.map(({ at, next }, index) => ({
    at,
    next: next === undefined || next === sessionId ? null : next,
    wait: waits && next === undefined && index === stops.length - 1 ? { until: hold.resetsAt } : null,
  }))
}

/** The feed with each stop where it broke the session off: before the first entry later than it, else at the end. */
export function withLimitStops(entries: FeedEntry[], stops: readonly LimitStopMark[]): FeedEntry[] {
  if (stops.length === 0) return entries
  const shown = [...entries]
  for (const stop of stops) {
    const time = Date.parse(stop.at)
    const after = shown.findIndex((entry) => entry.kind !== 'limitStop' && Date.parse(timeOf(entry)) > time)
    shown.splice(after < 0 ? shown.length : after, 0, { kind: 'limitStop', stop })
  }
  return shown
}

function timeOf(entry: Exclude<FeedEntry, { kind: 'limitStop' }>): string {
  return entry.kind === 'gap' ? entry.at : entry.kind === 'tools' ? entry.calls[0]!.line.at : entry.line.at
}
