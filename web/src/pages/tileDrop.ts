/** Where a tile of the feed carried by the pointer would open (BTN-2387): the geometry alone, `useTileDrag` has the rest. */
import type { PanelPlace } from './panelSplit.js'

export type Side = PanelPlace['side']
export interface Point {
  x: number
  y: number
}
type Span = Pick<DOMRect, 'left' | 'right'>
type Box = Span & Pick<DOMRect, 'top' | 'bottom'>

/** How close to an edge of the window it takes a tile, px, and how far it holds one it has taken. */
const TAKES = 88
const HOLDS = 170
/** How far towards an edge a tile that began under it is carried on before it counts, px. */
const ON = 40

/** One drag over a chat with no panel: a tile may lie where an edge takes it, so each edge waits till it is brought there. */
export interface EdgeWatch {
  /** Where the press began. */
  from: number
  ready: Set<Side>
  /** The edge that has the tile now. */
  side: Side | null
}

/** The edge of `room` that takes the tile at `point`; it marks in `watch` the edges the tile has been brought to. */
export function edgeAt(watch: EdgeWatch, point: Point, room: Box): Side | null {
  const inside = within(point, room)
  const depth = (side: Side, x: number) => (side === 'left' ? x - room.left : room.right - x)
  let taken: Side | null = null
  for (const side of ['left', 'right'] as const) {
    const deep = depth(side, point.x)
    if (deep > TAKES || depth(side, watch.from) - deep > ON) watch.ready.add(side)
    if (inside && watch.ready.has(side) && deep < (watch.side === side ? HOLDS : TAKES)) taken = side
  }
  return taken
}

export function within({ x, y }: Point, box: Box): boolean {
  return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom
}

/** The place among `tabs` a drop at `x` gives: before the first one whose middle is further. */
export function tabPlace(x: number, tabs: Span[]): number {
  return tabs.filter((tab) => x > (tab.left + tab.right) / 2).length
}
