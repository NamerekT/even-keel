// When the agent-bridge hook asks a session for a handoff (BTN-86, BTN-2436): once the session has read
// `SPENT_LIMIT` tokens in all, at its context's ceiling at the latest. Every request re-reads the whole context, so
// the sum grows with both the context and the number of requests, and one number suits models that grow their context
// by small steps and by large ones (`docs/sessions/checkpoint.md`, "Why the tokens spent").

import { CLAUDE } from '../claude/name.js'
import { CODEX } from '../codex/name.js'
import type { TokenTotals } from '../sessions/feed.js'
import type { CheckpointShares } from '../state.js'

/** The tokens a session has read in all its requests when it is first asked for a handoff. */
export const SPENT_LIMIT = 8_000_000
/** Below this context the tokens spent ask for nothing: a fresh session would start its work not much smaller. */
export const SPENT_FLOOR = 150_000
/** The context a session is asked at whatever it has spent, while its window is not known. */
export const CONTEXT_CEILING = 300_000
/** The context a session is asked at while the tokens it has spent are not known. */
export const DEFAULT_FIRST = 200_000

/** What a project's sessions are first asked at, for the page: `spent` — tokens read in all, `config` — the pinned context size. */
export interface CheckpointThreshold {
  project: string
  source: 'spent' | 'config'
  tokens: number
}

/**
 * What the hook of one chain session gets: the session's thresholds, how many handoffs the task has had, and the
 * session's context, read by the agent's adapter so the hook reads no transcript; `null` — not known yet.
 */
export interface SessionCheckpoint {
  project: string
  task: string
  handoffs: number
  /** The context size of the first nudge; under `spent` — the ceiling for a session that has not spent its tokens yet. */
  first: number
  /**
   * `spent` — asked by the tokens spent; `config` — by the pinned context size; `default` — by the hook's own one, the
   * tokens not known, and `window` — by that one lowered to fit the session's context window; `off` — the project turned
   * handoffs by context off (`contextHandoffs`, BTN-255) and the hook asks for none at any size.
   */
  source: CheckpointThreshold['source'] | 'default' | 'window' | 'off'
  /** The hook's late and hard thresholds at most, from the session's window (BTN-259); `null` — the hook keeps its own. */
  late: number | null
  hard: number | null
  /** The tokens the session has read so far; `null` — not known: a machine on an older version does not tell. */
  spent: number | null
  /**
   * The tokens spent the session is first asked at, and the least context it is asked by them at; `null` — not by them,
   * as of now: a session that has not changed a project file yet gets them after its first edit (BTN-2551).
   */
  spentLimit: number | null
  spentFloor: number | null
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

export const CLAUDE_COMPACTION_GAP = 32_000
/**
 * Where an agent compacts its context by itself, by the window it reports. Claude Code: about 32k short of it (BTN-377),
 * measured on 56 auto-compactions of a 250k window at 216–227k and on a 400k window at a median 369k. Codex: at 90% of
 * the model's raw window, of which it reports 95% (codex-cli 0.179.0, BTN-2768). An agent not here has no point by its
 * window alone: OpenCode's depends on the model's limits and comes as `compactAt` (`compactionPoint`).
 */
const COMPACTION_POINT: Readonly<Record<string, (window: number) => number>> = {
  [CLAUDE]: (window) => window - CLAUDE_COMPACTION_GAP,
  [CODEX]: (window) => (window * 18) / 19,
}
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
 * The context thresholds of one session: one not pinned over the share of its window goes down to it, and it, the late
 * and the hard ones are capped by theirs and, where the session's compaction point is known, by that point less the
 * margin. One pinned in the settings stays as it is, past the window too, with the hook's own later thresholds: whoever
 * pinned it meant it. `compactAt` — where this session compacts: as Even Keel set it (a Codex or OpenCode session
 * started with its profile's `window`), or by its model's limits (OpenCode without one); of it and the agent's point by
 * the window the earlier one counts.
 */
export function withinWindow(
  threshold: Pick<SessionCheckpoint, 'first' | 'source'>,
  window: number | null,
  shares: CheckpointShares = DEFAULT_SHARES,
  agent: string | null = null,
  compactAt: number | null = null,
): Pick<SessionCheckpoint, 'first' | 'source' | 'late' | 'hard'> {
  if (window === null || threshold.source === 'config') return { ...threshold, late: null, hard: null }
  const own = agent === null ? undefined : COMPACTION_POINT[agent]?.(window)
  // `Infinity` — no point known: the share alone stands.
  const point = Math.min(compactAt ?? Infinity, own ?? Infinity)
  const capped = (key: keyof CheckpointShares) => Math.min(shareOf(window, shares[key]), thousands(point - marginOf(point)))
  const cap = capped('first')
  const first = threshold.first > cap ? { first: cap, source: 'window' as const } : threshold
  return { ...first, late: capped('late'), hard: capped('hard') }
}

/** All the tokens the model read over the session's requests; what it wrote is read again by the next request. */
export const spentOf = (tokens: TokenTotals): number => tokens.input + tokens.cacheRead + tokens.cacheWrite

export interface SessionFacts {
  /** The number from the settings or the task's label, a context size; `null` — none, the tokens spent decide. */
  pinned: number | null
  spent: number | null
  window: number | null
  shares: CheckpointShares
  agent: string | null
  compactAt: number | null
  /** Whether the session has changed a project file (`ProjectChanges`); `null` or absent — its machine does not tell. */
  edited?: boolean | null
}

/** What one session is asked for a handoff at. */
export function sessionThreshold(
  { pinned, spent, window, shares, agent, compactAt, edited }: SessionFacts,
): Pick<SessionCheckpoint, 'first' | 'source' | 'late' | 'hard' | 'spent' | 'spentLimit' | 'spentFloor'> {
  if (pinned !== null || spent === null) {
    const byContext = pinned === null ? { first: DEFAULT_FIRST, source: 'default' as const } : { first: pinned, source: 'config' as const }
    return { ...withinWindow(byContext, window, shares, agent, compactAt), spent, spentLimit: null, spentFloor: null }
  }
  const ceiling = withinWindow({ first: window ?? CONTEXT_CEILING, source: 'spent' }, window, shares, agent, compactAt)
  // With no edit yet the next session would read the same area again, so only the ceiling asks (BTN-2551).
  const byTokens = edited !== false
  return { ...ceiling, source: 'spent', spent, spentLimit: byTokens ? SPENT_LIMIT : null, spentFloor: byTokens ? SPENT_FLOOR : null }
}

/** `pinned` — the context size from the settings; `null` — the tokens spent decide. */
export function checkpointThreshold(project: string, pinned: number | null): CheckpointThreshold {
  return pinned === null ? { project, source: 'spent', tokens: SPENT_LIMIT } : { project, source: 'config', tokens: pinned }
}
