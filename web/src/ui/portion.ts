/**
 * How a long list that is no table is cut (BTN-2795): a first view of `first` rows — one portion, or a short digest —
 * and a portion more for every press of "Show more". The portion is the person's own (`usePageSize`), one for all lists.
 */
export interface Portion {
  shown: number
  /** How many rows the next press adds; 0 — all are shown. */
  next: number
  /** Something is opened past the first view. */
  collapsible: boolean
}

export function portionOf(total: number, steps: number, size: number, first = size): Portion {
  const shown = Math.min(total, first + steps * size)
  return { shown, next: Math.min(size, total - shown), collapsible: shown > first }
}

/** How many presses bring the row at `at` (from 0) into view. */
export function stepsShowing(at: number, size: number, first = size): number {
  return at < first ? 0 : Math.ceil((at + 1 - first) / size)
}
