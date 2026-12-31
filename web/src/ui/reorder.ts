export type Blockers = ReadonlyMap<string, readonly string[]>

export interface Bounds {
  min: number
  max: number
}

export interface Point {
  x: number
  y: number
}

export interface Box {
  left: number
  top: number
  width: number
  height: number
}

export function dropBounds(order: string[], blockers: Blockers, from: number, pinned: number): Bounds {
  const id = order[from]!
  const own = new Set(blockers.get(id) ?? [])
  let min = pinned
  let max = order.length - 1
  for (const [index, other] of order.entries()) {
    if (own.has(other)) min = Math.max(min, index > from ? index : index + 1)
    if (blockers.get(other)?.includes(id)) max = Math.min(max, index > from ? index - 1 : index)
  }
  return { min, max }
}

export function clampDrop(bounds: Bounds, target: number, from: number): number {
  if (bounds.min > bounds.max) return from
  return Math.min(bounds.max, Math.max(bounds.min, target))
}

export function relatives(order: string[], blockers: Blockers, id: string): { blockers: string[]; dependents: string[] } {
  const own = blockers.get(id) ?? []
  return {
    blockers: order.filter((other) => own.includes(other)),
    dependents: order.filter((other) => blockers.get(other)?.includes(id)),
  }
}

/** How deep an edge of the view a held card scrolls the page from, in px, and its full speed there, px a millisecond. */
const EDGE = 56
const EDGE_SPEED = 1.1
/** A frame longer than this counts as this one: the page does not leap after a stall. */
const EDGE_FRAME_MS = 48

/**
 * How far a box scrolls in a frame of `elapsed` ms with the pointer at `y`: the deeper in its `edge`, the faster. `view`
 * is its two ends along the way it scrolls.
 */
export function edgeStep(y: number, view: { top: number; bottom: number }, elapsed: number, edge = EDGE): number {
  const up = view.top + edge - y
  const down = y - (view.bottom - edge)
  const depth = Math.min(1, Math.max(0, up, down) / edge)
  if (depth === 0) return 0
  return Math.sign(down - up) * depth * EDGE_SPEED * Math.min(elapsed, EDGE_FRAME_MS)
}

/** A transform past the list's edge grows the page, and the page shrinks back on drop: the scroll jumps. */
export function clampShift(box: Box, area: { width: number; height: number }, shift: Point): Point {
  return {
    x: Math.min(area.width - box.left - box.width, Math.max(-box.left, shift.x)),
    y: Math.min(area.height - box.top - box.height, Math.max(-box.top, shift.y)),
  }
}

/**
 * The top of each card once the cards stand in `order` (indices into `boxes`): each keeps its own height
 * and the gaps between places stay, so a milestone divider stays between the same places.
 */
export function stackedTops(boxes: Box[], order: number[]): number[] {
  const tops = new Array<number>(boxes.length)
  let top = boxes[0]?.top ?? 0
  for (const [place, index] of order.entries()) {
    tops[index] = top
    const next = boxes[place + 1]
    if (next !== undefined) top += boxes[index]!.height + next.top - boxes[place]!.top - boxes[place]!.height
  }
  return tops
}

/**
 * How far each row stands from its own place while `dragged` is held `shift` away and the rows preview `preview`
 * (`rows` — their order before the drag, `boxes` — their boxes in it). The other rows move only up or down: a locked
 * row keeps its indent wherever it goes (BTN-1767). Rows that stay put are left out.
 */
export function dragOffsets(boxes: Box[], rows: string[], preview: string[], dragged: string, shift: Point): Map<string, Point> {
  const tops = stackedTops(
    boxes,
    preview.map((id) => rows.indexOf(id)),
  )
  const offsets = new Map<string, Point>()
  for (const [index, id] of rows.entries()) {
    if (id !== dragged && tops[index] !== boxes[index]!.top) offsets.set(id, { x: 0, y: tops[index]! - boxes[index]!.top })
  }
  offsets.set(dragged, shift)
  return offsets
}

/** A row of the list and its top in the list's layout. */
export interface Row {
  id: string
  top: number
}

export interface RowShift {
  id: string
  /** How far the row stands from where it stood: it starts there and glides to `translate: none`. */
  shift: number
  /** The row that changed its place, drawn over the rows it passes. */
  lifted: boolean
}

/**
 * The FLIP of an order the server changed (BTN-1612): the rows on screen before and after whose place among those rows
 * changed. A row that came or went, or that only moved because one did, is not among them: its motion is its own.
 * The rows out of the longest run that kept its order are the lifted ones, so of two that swap the one going up is.
 */
export function reorderShifts(before: readonly Row[], after: readonly Row[], still: boolean): RowShift[] {
  if (still) return []
  const tops = new Map(before.map((row) => [row.id, row.top]))
  const common = after.filter((row) => tops.has(row.id))
  const ids = new Set(common.map((row) => row.id))
  const ranks = new Map(before.filter((row) => ids.has(row.id)).map((row, rank) => [row.id, rank]))
  const sequence = common.map((row) => ranks.get(row.id)!)
  const kept = longestRising(sequence)
  return common.flatMap((row, rank) => {
    const shift = tops.get(row.id)! - row.top
    if (sequence[rank] === rank || Math.abs(shift) < 1) return []
    return [{ id: row.id, shift, lifted: !kept.has(rank) }]
  })
}

/** A card of a grid, or a row of several tables, and its corner in the container's layout. */
export interface Place extends Point {
  id: string
}

export interface PlaceShift {
  id: string
  /** How far the card stands from where it stood: it starts there and glides to `translate: none`. */
  shift: Point
  lifted: boolean
}

/**
 * The FLIP of a grid's order (BTN-2234). Unlike a list's row, a card that kept its rank glides too once any order
 * changed: a card taken to another line changes that line's height and moves the ones under it.
 */
export function placeShifts(before: readonly Place[], after: readonly Place[], still: boolean): PlaceShift[] {
  if (still) return []
  const places = new Map(before.map((each) => [each.id, each]))
  const common = after.filter((each) => places.has(each.id))
  const ids = new Set(common.map((each) => each.id))
  const ranks = new Map(before.filter((each) => ids.has(each.id)).map((each, rank) => [each.id, rank]))
  const sequence = common.map((each) => ranks.get(each.id)!)
  if (sequence.every((rank, at) => rank === at)) return []
  const kept = longestRising(sequence)
  return common.flatMap((each, at) => {
    const was = places.get(each.id)!
    const shift = { x: was.x - each.x, y: was.y - each.y }
    return Math.hypot(shift.x, shift.y) < 1 ? [] : [{ id: each.id, shift, lifted: !kept.has(at) }]
  })
}

/**
 * The cards that went up past another one, by the orders before and after (BTN-2271). `lifted` names the fewest cards that
 * explain the order instead: of two that pass a third it is the third, the one that sank.
 */
export function overtakers(before: readonly string[], after: readonly string[]): Set<string> {
  const ranks = new Map(before.map((id, rank) => [id, rank]))
  const found = new Set<string>()
  let highest = Infinity
  for (const id of [...after].reverse()) {
    const rank = ranks.get(id)
    if (rank === undefined) continue
    if (rank > highest) found.add(id)
    highest = Math.min(highest, rank)
  }
  return found
}

const RAISE_MS = 180
const RAISE_MS_PER_PX = 0.3
const RAISE_MAX_MS = 400

/**
 * How long cards glide when one may cross the whole list (BTN-2271): by the longest way of the reorder, one time for all.
 * In 150 ms a card six places down passes more than its own height a frame, and the eye takes it for a jump.
 */
export function raiseMs(shifts: readonly Pick<PlaceShift, 'shift'>[]): number {
  const far = Math.max(0, ...shifts.map(({ shift }) => Math.hypot(shift.x, shift.y)))
  return Math.min(RAISE_MAX_MS, RAISE_MS + RAISE_MS_PER_PX * far)
}

/** The places of the longest rising run of `values`; of equal runs, the one ending lowest. */
export function longestRising(values: readonly number[]): Set<number> {
  const tails: number[] = []
  const previous = new Array<number>(values.length).fill(-1)
  for (const [index, value] of values.entries()) {
    let low = 0
    let high = tails.length
    while (low < high) {
      const middle = (low + high) >> 1
      if (values[tails[middle]!]! < value) low = middle + 1
      else high = middle
    }
    if (low > 0) previous[index] = tails[low - 1]!
    tails[low] = index
  }
  const run = new Set<number>()
  for (let at = tails.at(-1) ?? -1; at >= 0; at = previous[at]!) run.add(at)
  return run
}

export function nearestIndex(centers: Point[], point: Point): number {
  let best = 0
  let bestDistance = Infinity
  for (const [index, center] of centers.entries()) {
    const distance = Math.hypot(center.x - point.x, center.y - point.y)
    if (distance < bestDistance) {
      best = index
      bestDistance = distance
    }
  }
  return best
}
