// The context size of the agent-bridge hook's first nudge for one project (BTN-86). A handoff pays off when the
// cache reads it saves over the work left outweigh the note and the successor's recovery, so the threshold is
// the successor's context plus the handoff's cost in cache reads of the work left. Only what does not depend
// on the threshold itself is measured: the work left is a constant, or a higher threshold would shorten the
// measured remainder and pull itself up.

import { CLAUDE } from '../claude/name.js'
import type { CheckpointShares } from '../state.js'

export const DEFAULT_FIRST = 200_000
const MIN_FIRST = 150_000
const MAX_FIRST = 250_000
/** Requests still ahead of a session at the threshold: about the lower quartile of what was measured. */
const WORK_LEFT = 40
export const MIN_HANDOFFS = 20
export const MIN_SESSIONS = 50

export interface CheckpointMeasure {
  /** Sessions started from a checkpoint note. */
  handoffs: number
  /** Sessions whose context went over 150k. */
  sessions: number
  /** Median context of a successor at its 15th request, tokens. */
  base: number | null
  /** Median spend of a session from writing the note to its end, $. */
  note: number | null
  /** Median spend of a successor before its first edit, $. */
  recovery: number | null
  /** Cache read price of the successors' model, $ per million tokens. */
  cacheRead: number | null
}

export interface CheckpointThreshold {
  project: string
  first: number
  source: 'default' | 'config' | 'calibrated'
  handoffs: number
  sessions: number
}

/**
 * What the hook of one chain session gets: the project's threshold, how many handoffs the task has had, and the
 * session's context, read by the agent's adapter so the hook reads no transcript; `null` — not known yet.
 */
export interface SessionCheckpoint {
  project: string
  task: string
  handoffs: number
  first: number
  /**
   * `window` — the project's threshold was lowered to fit the session's context window; `off` — the project turned
   * handoffs by context off (`contextHandoffs`, BTN-255) and the hook asks for none at any size.
   */
  source: CheckpointThreshold['source'] | 'window' | 'off'
  /** The hook's late and hard thresholds at most, from the session's window (BTN-259); `null` — the hook keeps its own. */
  late: number | null
  hard: number | null
  context: number | null
  /** The note the hook asks the session for (`noteFileOf`): one of the task's own in a project without git (BTN-964). */
  note: string
}

/**
 * The percents of a session's context window the thresholds come at, at most, unless the settings give others
 * (`stats.checkpointShares`, BTN-261): the first nudge — past it the agent's own compaction may come first (BTN-187),
 * the late nudges and the hard threshold of a held task (BTN-259).
 */
export const DEFAULT_SHARES: Readonly<CheckpointShares> = Object.freeze({ first: 72, late: 85, hard: 95 })

/**
 * How far short of its window an agent compacts its context by itself (BTN-377): Claude Code about 32k, measured on
 * 56 auto-compactions of a 250k window at 216–227k and on a 400k window at a median 369k. An agent not here keeps
 * the shares alone until its point is measured.
 */
export const CLAUDE_COMPACTION_GAP = 32_000
const COMPACTION_GAP: Readonly<Record<string, number>> = { [CLAUDE]: CLAUDE_COMPACTION_GAP }
/**
 * How far before that point every threshold comes at least: room for two or three steps of 10–20k and the note
 * (EKR-206: 30k, and 15k for a held task, let the compaction come first). On a small window at most a quarter of the
 * point, or the threshold would fall to the context a session starts its work with.
 */
const BEFORE_COMPACTION = 45_000
const marginOf = (point: number) => Math.min(BEFORE_COMPACTION, point / 4)

const thousands = (tokens: number) => Math.floor(tokens / 1000) * 1000
const shareOf = (window: number, percent: number) => thousands((window * percent) / 100)

/**
 * The thresholds of one session: a default or calibrated one over the share of its window goes down to it, and
 * it, the late and the hard ones are capped by theirs and, for an agent whose compaction is measured, by that
 * point less the margin. One pinned in the settings stays as it is, past the window too, with the hook's own
 * later thresholds: whoever pinned it meant it. `compactAt` — where Even Keel set the session to compact (a Codex
 * session started with `codexAutoCompactWindow`), over the agent's measured gap.
 */
export function withinWindow(
  threshold: Pick<SessionCheckpoint, 'first' | 'source'>,
  window: number | null,
  shares: CheckpointShares = DEFAULT_SHARES,
  agent: string | null = null,
  compactAt: number | null = null,
): Pick<SessionCheckpoint, 'first' | 'source' | 'late' | 'hard'> {
  if (window === null || threshold.source === 'config') return { ...threshold, late: null, hard: null }
  const gap = agent === null ? undefined : COMPACTION_GAP[agent]
  const point = compactAt ?? (gap === undefined ? undefined : window - gap)
  const capped = (key: keyof CheckpointShares) => {
    const share = shareOf(window, shares[key])
    return point === undefined ? share : Math.min(share, thousands(point - marginOf(point)))
  }
  const cap = capped('first')
  const first = threshold.first > cap ? { first: cap, source: 'window' as const } : threshold
  return { ...first, late: capped('late'), hard: capped('hard') }
}

function calibrated(measure: CheckpointMeasure): number | null {
  const { base, note, recovery, cacheRead } = measure
  if (measure.handoffs < MIN_HANDOFFS || measure.sessions < MIN_SESSIONS) return null
  if (base === null || note === null || recovery === null || cacheRead === null || cacheRead <= 0) return null
  const first = base + (note + recovery) / ((cacheRead / 1_000_000) * WORK_LEFT)
  return Math.min(MAX_FIRST, Math.max(MIN_FIRST, Math.round(first / 1000) * 1000))
}

/** `measure` is null when there are no statistics; `pinned` is the number from the config, which switches calibration off. */
export function checkpointThreshold(project: string, measure: CheckpointMeasure | null, pinned: number | null): CheckpointThreshold {
  const counts = { handoffs: measure?.handoffs ?? 0, sessions: measure?.sessions ?? 0 }
  if (pinned !== null) return { project, first: pinned, source: 'config', ...counts }
  const first = measure === null ? null : calibrated(measure)
  if (first === null) return { project, first: DEFAULT_FIRST, source: 'default', ...counts }
  return { project, first, source: 'calibrated', ...counts }
}
