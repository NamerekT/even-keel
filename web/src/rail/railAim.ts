/** Where a carried row of the rail would go (BTN-2660), by the places as they stood with nothing moved. */

export interface Size {
  top: number
  height: number
}

/** Past a place's foot by this much the pointer is still on it. */
const AFTER = 6

/**
 * The pointer at `y`: `into` — the place whose middle half it is on, `to` — the place it would take between the others.
 * `from` — its own place, `null` for what comes from outside the list; `canInto` is false for a folder.
 */
export function aimList(y: number, sizes: readonly Size[], from: number | null, canInto: boolean): { into: number | null; to: number } {
  const over = sizes.findIndex((each) => y < each.top + each.height + AFTER)
  const at = over < 0 ? sizes.length - 1 : over
  const part = (y - sizes[at]!.top) / sizes[at]!.height
  const into = canInto && over >= 0 && at !== from && part > 0.25 && part < 0.75 ? at : null
  if (from === null) return { into, to: over < 0 ? sizes.length : part > 0.5 ? at + 1 : at }
  const to = at > from ? (part > 0.5 ? at : at - 1) : at < from ? (part < 0.5 ? at : at + 1) : at
  return { into, to }
}

/** A folder's row whose top is at `top` changes places with those whose middle it has passed. */
export function aimRows(top: number, sizes: readonly Size[], from: number): number {
  const bottom = top + sizes[from]!.height
  const middle = (each: Size) => each.top + each.height / 2
  return from + sizes.filter((each, at) => at > from && bottom > middle(each)).length - sizes.filter((each, at) => at < from && top < middle(each)).length
}

/** How far each place moves for the carried one to go from `from` to `to`; `carried` — its height when `from` is `null`. */
export function shifts(sizes: readonly Size[], from: number | null, to: number | null, carried: number): number[] {
  const gap = sizes.length > 1 ? sizes[1]!.top - sizes[0]!.top - sizes[0]!.height : 0
  const step = (from === null ? carried : sizes[from]!.height) + gap
  return sizes.map((_, at) => {
    if (to === null) return 0
    if (from === null) return at >= to ? step : 0
    if (at > from && at <= to) return -step
    return at < from && at >= to ? step : 0
  })
}
