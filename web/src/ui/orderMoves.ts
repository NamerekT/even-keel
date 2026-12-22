import { longestRising, type Row } from './reorder.js'

export interface RowBox extends Row {
  height: number
}

export interface Span {
  top: number
  bottom: number
}

export interface OrderMove {
  id: string
  /** How far from its place the row starts, px. */
  from: number
  /** It comes from out of sight: it fades in rather than flies over the list. */
  fade: boolean
  /** Drawn over the rows it passes. */
  lifted: boolean
}

const FADE_SHIFT = 16

/**
 * How the rows take another order, by their places on the screen; `list` is the list as it stands in the new order, `view`
 * its visible part. A long list's rows go thousands of pixels: gliding them all leaves the view empty half way, so only a
 * row seen before and after glides. No row starts beyond the list's ends: a list that got shorter would show a scrollbar
 * for the length of the glide.
 */
export function orderMoves(before: readonly RowBox[], after: readonly RowBox[], list: Span, view: Span): OrderMove[] {
  const seen = (row: RowBox) => row.top + row.height > view.top && row.top < view.bottom
  const old = new Map(before.map((row, rank) => [row.id, { row, rank }]))
  const common = after.filter((row) => old.has(row.id))
  const kept = longestRising(common.map((row) => old.get(row.id)!.rank))
  const steady = new Set(common.filter((_, at) => kept.has(at)).map((row) => row.id))
  return after.flatMap((row): OrderMove[] => {
    if (!seen(row)) return []
    const was = old.get(row.id)?.row
    const within = (from: number) => Math.min(Math.max(0, list.bottom - row.height - row.top), Math.max(Math.min(0, list.top - row.top), from))
    if (was === undefined || !seen(was)) {
      return [{ id: row.id, from: within(was !== undefined && was.top < row.top ? -FADE_SHIFT : FADE_SHIFT), fade: true, lifted: false }]
    }
    const from = within(was.top - row.top)
    return Math.abs(from) < 1 ? [] : [{ id: row.id, from, fade: false, lifted: !steady.has(row.id) }]
  })
}
