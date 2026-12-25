import type { TabPlace } from '../../../src/browser/place.js'
import type { MediaPlace } from '../../../src/sessions/page-note.js'
import { cropName, shotName, type FileBlock, type FilePlace, type MediaBlock, type PlaceBlock } from './replyBlocks.js'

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

export const MEDIA: MediaPlace = { kind: 'image', ref: 's-1/tool:call/0', name: 'cart.png', size: { width: 1600, height: 1200 }, box: { x: 200, y: 100, width: 400, height: 80 } }

/** A remark to an area of a picture, or of a video at the moment `at`, with its piece. */
export const mediaBlock = (id: string, reply: string, at?: number): MediaBlock => {
  const on: MediaPlace = at === undefined ? MEDIA : { ...MEDIA, kind: 'video', ref: 's-1/share:call/0', name: 'motion.webm', at }
  return {
    id,
    kind: 'media',
    quote: on.name,
    reply,
    tab: { ref: on.ref, title: on.name, media: [{ kind: on.kind, name: on.name, ref: on.ref, from: `of/${on.name}` }] },
    on,
    shot: new File([id], cropName(id), { type: 'image/jpeg' }),
  }
}

/** A reply to text selected in the file `name`, shown in a tab of its own. */
export const fileBlock = (id: string, quote: string, reply: string, name = 'order.ts', on: Partial<FilePlace> = {}): FileBlock => {
  const ref = `shared/s-1/call-1/0/${name}`
  const path = `/srv/repo/${name}`
  return { id, kind: 'file', quote, reply, tab: { kind: 'file', ref, title: name, path }, on: { ref, path, from: 12, to: 14, start: 40, look: 'source', ...on } }
}
