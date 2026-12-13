import { CLAUDE } from '../../../src/claude/name.js'
import type { CheckpointShares, ProjectTask, SessionView } from '../../../src/state.js'
import { withinWindow } from '../../../src/stats/checkpoint.js'

/** By the field of each share, the threshold in force where it is lower than the share says, tokens; `null` — nothing to say. */
export interface CheckpointCuts {
  shareFirst: number | null
  shareLate: number | null
  shareHard: number | null
}

/** Where each nudge comes without a share: the most the calibration gives, the plugin's own late and hard thresholds. */
const WITHOUT_SHARES: CheckpointShares = { first: 250_000, late: 250_000, hard: 300_000 }

/**
 * The thresholds in force for the shares that Claude's own compaction brings down (EKR-206); one of the plugin or of
 * the calibration that comes before both is no news about the share. `undefined` — the form's value is not valid.
 */
export function checkpointCuts(window: number | null | undefined, shares: CheckpointShares | undefined): CheckpointCuts {
  if (window == null || shares === undefined) return { shareFirst: null, shareLate: null, shareHard: null }
  const uncut = { first: Infinity, source: 'calibrated' as const }
  const asked = withinWindow(uncut, window, shares)
  const held = withinWindow(uncut, window, shares, CLAUDE)
  const cut = (key: keyof CheckpointShares) => (held[key]! < Math.min(asked[key]!, WITHOUT_SHARES[key]) ? held[key] : null)
  return { shareFirst: cut('first'), shareLate: cut('late'), shareHard: cut('hard') }
}

/**
 * The window of the live Claude sessions, for a form with none set, where the account's is not known ahead: the largest,
 * so no session is asked later than the form says. `of` — the projects the form speaks for.
 */
export function liveClaudeWindow(
  sessions: readonly Pick<SessionView, 'task' | 'agent' | 'contextWindow'>[],
  tasks: readonly Pick<ProjectTask, 'id' | 'project'>[],
  of: (project: string) => boolean,
): number | null {
  const own = new Set(tasks.filter((task) => of(task.project)).map((task) => task.id))
  const windows = sessions.flatMap((each) => (each.agent === CLAUDE && each.contextWindow !== null && own.has(each.task) ? [each.contextWindow] : []))
  return windows.length === 0 ? null : Math.max(...windows)
}
