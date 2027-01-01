/**
 * What the mirror and its page show, to check one against the other after a press (BTN-2483, `docs/browser/mirror.md`):
 * the element on top at the points of a grid and the elements of the top layer, by the ids both sides know. The page's
 * client reads it too, so nothing of Node here.
 */

/** A side is still when nothing of it was scrolled, and nothing of it came, for this long. */
export const STILL_MS = 1_000
/** The distance of the grid's points, CSS pixels. */
export const GRID = 40
/** An element on top at so many points at least: one is a rounded corner or a line of text broken elsewhere. */
const POINTS = 2
/** A smaller share of the points is noise. */
const SHARE = 0.01
const MAX_POINTS = 4_000
const MAX_LAYER = 200
const KINDS = ['popover', 'dialog', 'fullscreen'] as const

export interface LayerItem {
  id: number
  kind: (typeof KINDS)[number]
  /** The element's tag and what it stands in: `div in frame`. */
  what: string
}

export interface Look {
  /** The document it is of. */
  doc: string
  width: number
  height: number
  /** Row by row: the id of the element on top; 0 — none; `null` — not known, it moves. */
  grid: Array<number | null>
  layer: LayerItem[]
  /**
   * What is on top between the grid's rows, of the mirror's look only: the person's fonts wrap lines elsewhere, and an
   * element lower than `GRID` then falls between two rows.
   */
  between?: number[]
  /** What each element of the grid is, of the page's look only. */
  names?: Record<number, string>
  /** How long ago anything of the page was scrolled, ms; of the page's look only. */
  scrolled?: number
}

export type Difference =
  | { kind: 'lost'; id: number; what: string; points: number }
  | { kind: 'layer'; id: number; what: string; layer: LayerItem['kind']; side: 'page' | 'mirror' }

/** The address without its parameters: what the log keeps and a closed line is remembered by. */
export function bareAddress(url: string): string {
  if (url.startsWith('data:')) return 'data:'
  return url.replace(/[?#].*$/s, '')
}

const has = (layer: readonly LayerItem[], { id, kind }: LayerItem) => layer.some((each) => each.id === id && each.kind === kind)

/** What two looks a moment apart agree on: whatever moves is not compared. `undefined` — the document is another. */
export function steady(first: Look, second: Look): Look | undefined {
  if (first.doc !== second.doc || first.width !== second.width || first.height !== second.height) return undefined
  return {
    ...second,
    grid: second.grid.map((id, at) => (first.grid[at] === id ? id : null)),
    layer: second.layer.filter((each) => has(first.layer, each)),
  }
}

/** How many of the points each element is on top at, where both sides are sure. */
export function pointsOf(page: readonly (number | null)[], mirror: readonly (number | null)[]): { points: Map<number, number>; sure: number } {
  const points = new Map<number, number>()
  let sure = 0
  page.forEach((id, at) => {
    if (id === null || (mirror[at] ?? null) === null) return
    sure++
    points.set(id, (points.get(id) ?? 0) + 1)
  })
  return { points, sure }
}

/**
 * What the page has and the mirror does not: an element on top at some points there and nowhere here, so what only moved
 * does not count; and the top layer, which is the same on both sides.
 */
export function differences(page: Look, mirror: Look): Difference[] {
  const layer = ([[page, mirror, 'page'], [mirror, page, 'mirror']] as const).flatMap(([one, other, side]) =>
    one.layer.filter((each) => !has(other.layer, each)).map(({ id, kind, what }): Difference => ({ kind: 'layer', id, what, layer: kind, side })),
  )
  const { points, sure } = pointsOf(page.grid, mirror.grid)
  const there = new Set([...mirror.grid, ...(mirror.between ?? [])])
  const lost = [...points].filter(([id, count]) => id > 0 && count >= POINTS && !there.has(id))
  if (lost.reduce((sum, [, count]) => sum + count, 0) <= sure * SHARE) return layer
  return [...layer, ...lost.sort(([, one], [, other]) => other - one).map(([id, count]): Difference => ({ kind: 'lost', id, what: page.names?.[id] ?? '', points: count }))]
}

const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0
const isItem = (value: unknown): value is LayerItem => {
  const item = value as Partial<LayerItem> | null
  return typeof item === 'object' && item !== null && isCount(item.id) && KINDS.includes(item.kind as 'popover') && typeof item.what === 'string' && item.what.length <= 200
}

/** A look as a viewer sent it; `undefined` — it is not one. */
export function lookOf(raw: unknown): Look | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const { doc, width, height, grid, layer, between } = raw as Record<string, unknown>
  if (typeof doc !== 'string' || doc.length > 40 || !isCount(width) || !isCount(height)) return undefined
  if (!Array.isArray(grid) || grid.length > MAX_POINTS || !grid.every((id) => id === null || isCount(id))) return undefined
  if (!Array.isArray(layer) || layer.length > MAX_LAYER || !layer.every(isItem)) return undefined
  // Two rows between each two of the grid.
  if (between !== undefined && (!Array.isArray(between) || between.length > 2 * MAX_POINTS || !between.every(isCount))) return undefined
  return { doc, width, height, grid: grid as Look['grid'], layer: layer.map(({ id, kind, what }) => ({ id, kind, what })), ...(between !== undefined && { between: between as number[] }) }
}
