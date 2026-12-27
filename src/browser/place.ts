/**
 * A place of a watched page that a person points at (BTN-2222, `docs/browser/places.md`): what is told of it, and what it
 * holds on to so that its mark stays there. The page's client reads it too, so nothing of Node here.
 */

/** In the page's CSS pixels, from the corner of what is seen of it. */
export interface Box {
  x: number
  y: number
  width: number
  height: number
}

/** An element a place holds on to: found again only when it is still the same thing. */
export interface PlaceNode {
  /** A selector a tree, from the page's own through each shadow root and frame on the way. */
  path: string[]
  tag: string
  name: string
  /** Only its order among siblings and next to no text tell it: a like element found there proves nothing (BTN-2611). */
  weak?: boolean
}

/** The block around a place's nodes, which stands when they are drawn anew. */
export interface PlaceBlockAround {
  path: string[]
  tag: string
  /** The place as picked: from the block's corner, and its size. */
  box: [x: number, y: number, width: number, height: number]
}

/** `[node, shift]` — so far from the same side of that node. */
type Edge = [node: number, shift: number]

export interface PlaceAnchor {
  /** None from a machine or a draft of before BTN-2611. */
  around?: PlaceBlockAround
  /** The page it is on, without a hash that only scrolls. */
  url: string
  /** Its edges are counted from the words of a text, not from its block. */
  tight: boolean
  nodes: PlaceNode[]
  left: Edge
  top: Edge
  right: Edge
  bottom: Edge
}

export interface PlaceMark {
  id: string
  anchor: PlaceAnchor
}

/** Where a mark is now: no `box` — its page went or its place is gone; `seen` — false while it is scrolled out of sight. */
export interface PlaceSpot {
  id: string
  box: Box | null
  seen: boolean
}

/** What of an address is left out of `PlaceAnchor.url`: a hash that only scrolls. */
export const SCROLL_HASH = /#(?![/!]).*$/

/** Why a place has no picture. */
export type NoShot = 'secret' | 'failed'

/** What a place is, told once when it is picked; its texts are the page's own, scrubbed of passwords. */
export interface TabPlace {
  of: 'element' | 'area'
  url: string
  title: string
  scroll: { x: number; y: number }
  page: { width: number; height: number }
  box: Box
  /** The headings, regions and the field's label around it, outermost first; none from a machine or a draft of before BTN-2381. */
  where?: string[]
  /** An element's selector as `tab_act` takes it; `null` — an area, or an element none was found for. */
  on: string | null
  role: string
  text: string
  /** What is inside an area, a line each. */
  items: string[]
  /** How many more there were. */
  more: number
  anchor: PlaceAnchor
  noShot: NoShot | null
}

/** The answer to a `point`, with the picture beside it; no `place` — there is nothing there, or the picking `failed`. */
export interface PickedPlace {
  id: string
  place: TabPlace | null
  failed?: boolean
}

export const MAX_MARKS = 50
const MAX_NODES = 4
const MAX_PATH = 12
const MAX_SELECTOR = 1_000
const MAX_ADDRESS = 4_096
const MAX_ID = 64

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const isText = (value: unknown, max: number): value is string => typeof value === 'string' && value.length <= max
export const isPlaceId = (value: unknown): value is string => isText(value, MAX_ID) && value !== ''

/** The marks as a page sent them; `undefined` — they are not such. */
export function marksOf(raw: unknown): PlaceMark[] | undefined {
  if (!Array.isArray(raw) || raw.length > MAX_MARKS) return undefined
  const marks = raw.map((each: { id?: unknown; anchor?: unknown } | null) => {
    const anchor = anchorOf(each?.anchor)
    return anchor === undefined || !isPlaceId(each?.id) ? undefined : { id: each.id, anchor }
  })
  return marks.includes(undefined) ? undefined : (marks as PlaceMark[])
}

const isPath = (path: unknown): path is string[] => Array.isArray(path) && path.length > 0 && path.length <= MAX_PATH && path.every((each) => isText(each, MAX_SELECTOR))

function aroundOf(raw: unknown): PlaceBlockAround | undefined {
  const { path, tag, box } = (raw ?? {}) as Record<string, unknown>
  return isPath(path) && isText(tag, 100) && Array.isArray(box) && box.length === 4 && box.every(isNumber) ? { path, tag, box: box as PlaceBlockAround['box'] } : undefined
}

export function anchorOf(raw: unknown): PlaceAnchor | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const { url, tight, nodes, left, top, right, bottom, around } = raw as Record<string, unknown>
  if (!isText(url, MAX_ADDRESS) || !Array.isArray(nodes) || nodes.length === 0 || nodes.length > MAX_NODES) return undefined
  const read = nodes.map((node: { path?: unknown; tag?: unknown; name?: unknown; weak?: unknown } | null): PlaceNode | undefined => {
    if (!isPath(node?.path)) return undefined
    return isText(node.tag, 100) && isText(node.name, 200) ? { path: node.path, tag: node.tag, name: node.name, ...(node.weak === true && { weak: true }) } : undefined
  })
  const block = around === undefined ? undefined : aroundOf(around)
  if (read.includes(undefined) || (around !== undefined && block === undefined)) return undefined
  const edge = (value: unknown): Edge | undefined =>
    Array.isArray(value) && value.length === 2 && Number.isInteger(value[0]) && value[0] >= 0 && value[0] < nodes.length && isNumber(value[1]) ? [value[0] as number, value[1]] : undefined
  const edges = { left: edge(left), top: edge(top), right: edge(right), bottom: edge(bottom) }
  if (Object.values(edges).includes(undefined)) return undefined
  return { url, tight: tight === true, nodes: read as PlaceNode[], ...(edges as Record<keyof typeof edges, Edge>), ...(block && { around: block }) }
}
