import { FOUND, PLACED } from '../../src/browser/pick-page.js'
import type { Box, PlaceMark } from '../../src/browser/place.js'
import type { AppTabMark } from '../../web/src/desktop/bridge.js'
import { HALF_MARK } from './tab-rules.js'

/**
 * What runs in a site to draw the marks of the chat there, as text for the reason of `src/browser/in-page.ts`. Its host is
 * the only thing the site can find: the shadow root is closed, and the code lives in a world of its own.
 */
export type LayerMark = AppTabMark & Pick<PlaceMark, 'anchor'>

const LAYER = `Symbol.for('even-keel.layer')`

/** The looks of `.live-marks*` and `.live-mark` (web/src/pages/liveTab.css): one blue with a white ring on any site. */
const FRAME = { position: 'absolute', 'box-sizing': 'border-box', border: '1.5px solid #2f5fd0', 'border-radius': '4px' }
const CIRCLE = {
  position: 'absolute', display: 'grid', 'place-items': 'center', 'box-sizing': 'border-box', width: `${2 * HALF_MARK}px`, height: `${2 * HALF_MARK}px`, border: '2px solid #ffffff',
  'border-radius': '50%', background: '#2f5fd0', 'box-shadow': '0 8px 24px rgb(0 0 0 / 0.25)', color: '#ffffff', font: `600 12px/1 system-ui, sans-serif`, 'font-variant-numeric': 'tabular-nums',
  transform: 'translate(-50%, -50%)',
}
const HOST = {
  all: 'initial', position: 'fixed', inset: '0', width: 'auto', height: 'auto', margin: '0', padding: '0', border: '0', background: 'transparent', overflow: 'hidden', 'pointer-events': 'none', display: 'block',
}

/** The looks of `.agent-cursor` there, without its label: that is in the page's language, which the app does not have. */
const POINTER = { position: 'absolute', left: '0', top: '0', width: '0', height: '0' }
const WAVE = { position: 'absolute', left: '-16px', top: '-16px', width: '32px', height: '32px', 'box-sizing': 'border-box', border: '2px solid rgb(0 0 0 / 0.88)', 'border-radius': '50%', 'box-shadow': '0 0 0 1px #ffffff', opacity: '0' }
const ARROW = { position: 'absolute', left: '-2px', top: '-2px', width: '20px', height: '20px', fill: 'rgb(0 0 0 / 0.88)', stroke: '#ffffff', 'stroke-width': '1.5px', 'stroke-linejoin': 'round', overflow: 'visible' }
/** `AgentPointerIcon` of the page. */
const ARROW_PATH = 'M2 2v14.5l4-3.6 2.6 5.6 2.9-1.3-2.6-5.5 5.6-.4Z'
const WAVE_MS = 400

/** The agent's pointer; `glide` — how long it goes to its place, ms: the press waits for it (`glideMs`). */
export interface LayerCursor {
  x: number
  y: number
  n: number
  glide: number
}

/** Draws the marks, the frame of what is pointed at and the agent's pointer, and keeps them in their places as the site moves; with none of them the layer is gone. */
export const drawLayer = (marks: readonly LayerMark[], under: Box | null, cursor: LayerCursor | null = null) => `(() => {
  const marks = ${JSON.stringify(marks)}
  const under = ${JSON.stringify(under)}
  const cursor = ${JSON.stringify(cursor)}
  const old = window[${LAYER}]
  if (marks.length === 0 && !under && !cursor) return old && old.end()
  if (old) return old.set(marks, under, cursor)
  // In a scope of its own: a name of the shared text never meets one of the layer's.
  const { placed } = (() => {
    ${FOUND}
    ${PLACED}
    return { placed }
  })()
  const put = (element, style) => {
    for (const [name, value] of Object.entries(style)) element.style.setProperty(name, value, 'important')
    return element
  }
  const make = (style) => put(document.createElement('div'), style)
  const host = document.createElement('div')
  host.setAttribute('popover', 'manual')
  host.setAttribute('aria-hidden', 'true')
  put(host, ${JSON.stringify(HOST)})
  const root = host.attachShadow({ mode: 'closed' })
  const lit = make(${JSON.stringify({ ...FRAME, background: 'rgb(47 95 208 / 0.1)' })})
  const pointer = make(${JSON.stringify(POINTER)})
  root.append(lit, pointer)
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches
  let at = null
  const point = (next) => {
    put(pointer, { display: next ? 'block' : 'none' })
    if (!next) return void (at = null)
    // Built by hand: a site may forbid markup from text.
    if (!pointer.firstChild) pointer.append(arrow())
    if (!at || at.x !== next.x || at.y !== next.y) {
      put(pointer, { transition: at && !still ? 'transform ' + next.glide + 'ms ease-out' : 'none', transform: 'translate(' + next.x + 'px, ' + next.y + 'px)' })
    }
    if (at && next.n > at.n && !still) {
      const wave = make(${JSON.stringify(WAVE)})
      pointer.prepend(wave)
      wave.animate([{ opacity: 1, transform: 'scale(0.2)' }, { opacity: 0, transform: 'scale(1)' }], { duration: ${WAVE_MS}, easing: 'ease-out' }).finished.then(() => wave.remove(), () => wave.remove())
    }
    at = next
  }
  const arrow = () => {
    const svg = (name, attributes) => {
      const element = document.createElementNS('http://www.w3.org/2000/svg', name)
      for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value)
      return element
    }
    const drawn = put(svg('svg', { viewBox: '0 0 20 20' }), ${JSON.stringify(ARROW)})
    drawn.append(svg('path', { d: ${JSON.stringify(ARROW_PATH)} }))
    return drawn
  }
  let shown = new Map()
  let now = { marks: [], under: null }
  let above = -1
  let frame = 0
  const place = (element, box) => put(element, box ? { display: 'block', left: box.x + 'px', top: box.y + 'px', width: box.width + 'px', height: box.height + 'px' } : { display: 'none' })
  const held = (value, whole) => Math.max(${HALF_MARK}, Math.min(value, whole - ${HALF_MARK})) + 'px'
  const raise = () => {
    if (!host.isConnected) {
      document.documentElement.append(host)
      above = -1
    }
    const over = document.querySelectorAll('dialog[open], :popover-open, :fullscreen').length
    if (over === above) return
    if (host.matches(':popover-open')) host.hidePopover()
    host.showPopover()
    above = document.querySelectorAll('dialog[open], :popover-open, :fullscreen').length
  }
  const step = () => {
    frame = requestAnimationFrame(step)
    try {
      raise()
    } catch {}
    place(lit, now.under)
    for (const mark of now.marks) {
      const parts = shown.get(mark.id)
      const found = placed(mark)
      const box = found && found.seen.width > 0 && found.seen.height > 0 ? found.seen : null
      place(parts.frame, box)
      put(parts.circle, box ? { display: 'grid', left: held(box.x + box.width, innerWidth), top: held(box.y, innerHeight) } : { display: 'none' })
    }
  }
  const layer = {
    set(marks, under, cursor) {
      now = { marks, under }
      point(cursor)
      const kept = new Map()
      for (const { id, n, active } of marks) {
        const parts = shown.get(id) || { frame: make(${JSON.stringify(FRAME)}), circle: make(${JSON.stringify(CIRCLE)}) }
        put(parts.frame, { background: active ? 'rgb(47 95 208 / 0.2)' : 'rgb(47 95 208 / 0.1)', 'box-shadow': active ? '0 0 0 1px #2f5fd0' : 'none' })
        parts.circle.textContent = String(n)
        kept.set(id, parts)
      }
      shown = kept
      const all = [...kept.values()]
      // The pointer stays where it is: put in again, it would jump to its new place.
      for (const each of [...root.children]) if (each !== lit && each !== pointer) each.remove()
      lit.after(...all.map((each) => each.frame), ...all.map((each) => each.circle))
      cancelAnimationFrame(frame)
      step()
    },
    show(on) {
      put(host, { visibility: on ? 'visible' : 'hidden' })
    },
    end() {
      cancelAnimationFrame(frame)
      host.remove()
      delete window[${LAYER}]
    },
  }
  window[${LAYER}] = layer
  layer.set(marks, under, cursor)
})()`

/** For the time of a picture; answers once the site is drawn so. A site that draws nothing now is not waited for. */
export const showLayer = (on: boolean) => `(async () => {
  const layer = window[${LAYER}]
  if (!layer) return
  layer.show(${on})
  if (!${on}) await new Promise((done) => {
    setTimeout(done, 200)
    requestAnimationFrame(() => requestAnimationFrame(done))
  })
})()`
