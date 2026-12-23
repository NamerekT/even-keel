import type { TabPlace } from '../../../src/browser/place.js'
import { shotName, type PlaceBlock } from './replyBlocks.js'

export const PLACE: TabPlace = {
  of: 'element',
  url: 'http://localhost:4761/cart',
  title: 'Cart',
  scroll: { x: 0, y: 120 },
  page: { width: 800, height: 600 },
  box: { x: 100, y: 50, width: 80, height: 30 },
  on: '#pay',
  role: 'button',
  text: 'Pay',
  items: [],
  more: 0,
  anchor: { url: 'http://localhost:4761/cart', tight: false, nodes: [{ path: ['#pay'], tag: 'button', name: 'Pay' }], left: [0, 0], top: [0, 0], right: [0, 0], bottom: [0, 0] },
  noShot: null,
}

/** A remark to a place, with a picture unless `shot` is false. */
export const placeBlock = (id: string, reply: string, shot = true): PlaceBlock => ({
  id,
  kind: 'place',
  quote: 'Pay',
  reply,
  tab: { ref: 'main', title: 'Cart' },
  on: PLACE,
  ...(shot && { shot: new File([id], shotName(id), { type: 'image/jpeg' }) }),
})
