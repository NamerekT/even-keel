import { isOwnName } from '../../../src/chain/fix.js'
import { CHECKOUT_KEY } from '../../../src/git/checkout-key.js'
import type { BranchDiff } from '../../../src/state.js'

/** The counter of the chat's foot, next to the branch: the lines of the task's branch, or of the main checkout. */
export interface ChatEdits extends BranchDiff {
  of: 'branch' | 'checkout'
}

/** Whose folder the chat's foot counts: a task's by `key` and `project`, or `checkout` — the project's main checkout. */
export interface EditsOf {
  key: string
  project?: string
  /** The project whose main checkout the session works in: a project chat on the hub's own machine (BTN-1840). */
  checkout?: string
}

/**
 * What the chat's foot counts next to the branch: only the changes of the folder the session works in, as the service
 * last read it (BTN-1424, BTN-1840). A tracker task's chat counts its branch against the main branch: every session of
 * the task shows the same, and a handoff does not empty it. A project chat counts what its main checkout has not pushed
 * to its upstream. A fix of main, a folder the service does not read (gone, no git, no upstream) and a clean one show
 * nothing; the session's own edits are never counted here, the feed shows them by file.
 */
export function chatEdits(diffs: Record<string, Record<string, BranchDiff>> | undefined, task: EditsOf | undefined): ChatEdits | null {
  if (task === undefined) return null
  const diff = task.checkout !== undefined
    ? diffs?.[task.checkout]?.[CHECKOUT_KEY]
    : task.project === undefined || isOwnName(task.key) ? undefined : diffs?.[task.project]?.[task.key]
  if (diff === undefined || (diff.added === 0 && diff.removed === 0)) return null
  return { ...diff, of: task.checkout === undefined ? 'branch' : 'checkout' }
}
