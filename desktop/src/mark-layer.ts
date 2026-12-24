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

/** Draws the marks and the frame of what is pointed at, and keeps them in their places as the site moves; with neither the layer is gone. */
export const drawLayer = (marks: readonly LayerMark[], under: Box | null) => `(() => {
  const marks = ${JSON.stringify(marks)}
  const under = ${JSON.stringify(under)}
  const old = window[${LAYER}]
  if (marks.length === 0 && !under) return old && old.end()
  if (old) return old.set(marks, under)
  ${FOUND}
  ${PLACED}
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
  root.append(lit)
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
    set(marks, under) {
      now = { marks, under }
      const kept = new Map()
      for (const { id, n, active } of marks) {
        const parts = shown.get(id) || { frame: make(${JSON.stringify(FRAME)}), circle: make(${JSON.stringify(CIRCLE)}) }
        put(parts.frame, { background: active ? 'rgb(47 95 208 / 0.2)' : 'rgb(47 95 208 / 0.1)', 'box-shadow': active ? '0 0 0 1px #2f5fd0' : 'none' })
        parts.circle.textContent = String(n)
        kept.set(id, parts)
      }
      shown = kept
      const all = [...kept.values()]
      root.replaceChildren(lit, ...all.map((each) => each.frame), ...all.map((each) => each.circle))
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
  layer.set(marks, under)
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
