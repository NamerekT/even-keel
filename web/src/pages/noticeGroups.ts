import { sameNotice, type Notice } from '../../../src/notice/notice.js'
import type { EvenKeelState, ForwardView } from '../../../src/state.js'
import type { ChainStatus } from '../state.js'
import type { BandTone } from '../ui/blocks.js'

export function projectErrors(order: Notice | null, status: ChainStatus): Notice[] {
  const paused = status.kind === 'paused' ? status.error : null
  const errors = paused === null ? [] : [paused]
  if (order !== null && !sameNotice(order, paused)) errors.push(order)
  return errors
}

type Leftovers = EvenKeelState['chain']['leftovers'][string]

export interface WarningCard {
  task: string
  /**
   * The latest commit, when the task has nothing but commands that failed after the green main: the last task of a push
   * carries them and did nothing wrong, so the card names the command's commit instead (BTN-2674).
   */
  afterGreen: string | null
  leftovers: Leftovers
}

/** A card per task with warnings; a task of `rows` is told of in its chain row. */
export function warningCards(leftovers: Leftovers, rows: readonly string[]): WarningCard[] {
  const shown = leftovers.filter((each) => !rows.includes(each.task))
  return [...new Set(shown.map((each) => each.task))].map((task) => {
    const own = shown.filter((each) => each.task === task)
    const commits = own.flatMap(({ notice }) => (notice.code === 'afterGreen.failed' ? [notice.params.commit] : []))
    return { task, afterGreen: commits.length === own.length ? commits.at(-1)! : null, leftovers: own }
  })
}

export function forwardTone(forward: ForwardView | undefined): BandTone | null {
  if (forward === undefined || ((forward.behind ?? 0) === 0 && forward.last?.push == null)) return null
  if ((forward.behind ?? 0) > 0 && forward.agent !== undefined) return 'note'
  return (forward.behind ?? 0) > 0 && forward.held ? 'error' : 'warn'
}
