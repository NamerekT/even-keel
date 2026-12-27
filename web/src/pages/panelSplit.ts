/** Where the chat's side panel stands and how the window is split between the two (BTN-2219). */

import { CORNERS, type Corner } from './cornerDrag.js'

/** The least widths, px; `chatPanel.css` has the same numbers. */
export const CHAT_MIN = 360
export const PANEL_MIN = 400
/** The dragged edge between them, px. */
export const SPLIT_WIDTH = 9
/** One press of an arrow, px. */
const STEP = 24

const KEY = 'even-keel.chat.panelPlace'

export interface PanelPlace {
  /** The panel's side of the window; the chat has the other. */
  side: 'left' | 'right'
  /** The chat's part of the window's width, 0…1: it stays through another size of the window. */
  share: number
  /** Where the small chat stands while the panel takes the whole window (BTN-2220). */
  corner: Corner
}

export const DEFAULT_PLACE: PanelPlace = { side: 'right', share: 0.38, corner: 'bottom-right' }

/** The chat's width with the edge under the pointer, px. */
export function chatWidthAt(x: number, frame: Pick<DOMRect, 'left' | 'right'>, side: PanelPlace['side']): number {
  return side === 'right' ? x - frame.left : frame.right - x
}

/** A width of the chat as its share of the frame, held to the least widths of both. */
export function shareOf(width: number, frame: number): number {
  return Math.max(CHAT_MIN, Math.min(width, frame - PANEL_MIN - SPLIT_WIDTH)) / frame
}

/** The chat's width after a key on the edge, before the limits; `null` — not a key of the edge. */
export function keyedWidth(key: string, width: number, frame: number, side: PanelPlace['side']): number | null {
  const chatLeft = side === 'right'
  if (key === 'ArrowLeft') return width + (chatLeft ? -STEP : STEP)
  if (key === 'ArrowRight') return width + (chatLeft ? STEP : -STEP)
  if (key === 'Home') return chatLeft ? 0 : frame
  if (key === 'End') return chatLeft ? frame : 0
  return key === 'Enter' ? frame / 2 : null
}

export function readPlace(storage: Pick<Storage, 'getItem'>): PanelPlace {
  try {
    const { side, share, corner } = JSON.parse(storage.getItem(KEY) ?? 'null') ?? {}
    return {
      side: side === 'left' || side === 'right' ? side : DEFAULT_PLACE.side,
      share: typeof share === 'number' && share > 0 && share < 1 ? share : DEFAULT_PLACE.share,
      corner: CORNERS.find((each) => each === corner) ?? DEFAULT_PLACE.corner,
    }
  } catch {
    return DEFAULT_PLACE
  }
}

export function writePlace(storage: Pick<Storage, 'setItem'>, place: PanelPlace): void {
  try {
    storage.setItem(KEY, JSON.stringify(place))
  } catch {}
}
