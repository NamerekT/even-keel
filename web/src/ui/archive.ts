import { isClosedLamp, type BlockLamp } from '../state.js'
import { PAGE_SIZES } from './pageSize.js'

export interface ArchiveView<T> {
  /** The chain outside the archive. */
  visible: T[]
  /** The unfolded pages of the archive, oldest first: they show under the archive line, not in the chain. */
  archived: T[]
  shown: number
  /** The folded ones, those the server has not given yet included. */
  hidden: number
  next: number
  /** How many archived rows the page has: the live ones and the loaded older pages. */
  loaded: number
  /** How many of the shown and of the hidden are fixes of main that are over rather than tasks. */
  shownFixes: number
  hiddenFixes: number
}

/** The archive's older pages the server gave (BTN-1445), oldest first, and how many it has beyond them. */
export interface OlderRows<T> {
  rows: T[]
  left: number
  /** How many of the oldest rows came ahead of any press (BTN-2111): they stay folded until one; absent — none. */
  spare?: number
}

/**
 * `asked` — how many rows the presses opened; a focused row opens the archive down to itself. A closed task whose cleanup
 * left work in its folder stays in view, out of the archive's count (BTN-332). The older pages stand above the live
 * closed blocks, those the chain holds left out. What the server has left and the rows loaded ahead count folded.
 */
export function archiveView<T extends { id: string; lamp: BlockLamp; work?: unknown }>(
  blocks: T[],
  asked: number,
  focus: string,
  older: OlderRows<T> = { rows: [], left: 0 },
  /** The rows of one portion (BTN-2795). */
  page: number = PAGE_SIZES[0],
): ArchiveView<T> {
  const closed = blocks.findIndex((block) => !isClosedLamp(block.lamp))
  const ids = new Set(blocks.map((block) => block.id))
  const live = blocks.slice(0, Math.max(0, (closed < 0 ? blocks.length : closed) - 1)).filter((block) => block.work === undefined)
  const archivable = [...older.rows.filter((row) => !ids.has(row.id)), ...live]
  const archived = archivable.length
  const target = archivable.findIndex((block) => block.id === focus)
  const down = target >= 0 ? archived - target : 0
  const wanted = Math.max(asked, Math.ceil(down / page) * page)
  const shown = Math.max(down, Math.min(archived - (older.spare ?? 0), wanted))
  const hidden = archived - shown + older.left
  const gone = new Set(live)
  const fixes = (part: T[]) => part.filter((block) => block.lamp === 'fixed').length
  const from = archived - shown
  return {
    visible: blocks.filter((block) => !gone.has(block)),
    archived: archivable.slice(from),
    shown,
    hidden,
    next: Math.min(page, hidden),
    loaded: archived,
    shownFixes: fixes(archivable.slice(from)),
    hiddenFixes: fixes(archivable.slice(0, from)),
  }
}
