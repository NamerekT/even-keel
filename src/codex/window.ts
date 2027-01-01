import { CLAUDE_COMPACTION_GAP } from '../stats/checkpoint.js'

/**
 * The token count a session with this window compacts at: where Claude's does with the same window (BTN-810), and no
 * later than 90% of it, which Codex takes over a higher limit (BTN-2768).
 */
export function compactionLimit(window: number): number {
  return Math.min(window - CLAUDE_COMPACTION_GAP, Math.floor((window * 9) / 10))
}

/** A chain session's window and its compaction point as `codex exec` flags; none — the model's own. */
export function windowArgs(window: number | undefined): string[] {
  return window === undefined ? [] : ['-c', `model_context_window=${window}`, '-c', `model_auto_compact_token_limit=${compactionLimit(window)}`]
}
