/**
 * The page's side of the check of its mirror (BTN-2483, `mirror-look.ts`), a text in the recording of `mirror-page.ts`:
 * it needs `mirror` (the recorder's ids), `doc` and
 * `rolledAt` (the time of the last scroll) there. `web/src/mirror/look.ts` looks at the mirror the same way.
 */
import { GRID } from './mirror-look.js'

/** The page is not held longer than this at a time, ms. */
const SLICE_MS = 8

export const LOOK_SCRIPT = String.raw`
  const lookAt = async () => {
    const of = doc, W = innerWidth, H = innerHeight
    const inner = (node) => { if (node.localName !== 'iframe' && node.localName !== 'frame') return null; try { return node.contentDocument } catch { return null } }
    const upOf = (node) => node.parentElement || node.getRootNode().host || (node.ownerDocument.defaultView && node.ownerDocument.defaultView.frameElement) || null
    const idOf = (node) => (node ? mirror.getId(node) : 0)
    /** The nearest around it the recorder knows; the page's background is one, whether it is the body or the root. */
    const known = (node) => {
      while (node && !(idOf(node) > 0)) node = upOf(node)
      return node && node.localName === 'body' ? node.ownerDocument.documentElement : node
    }
    const nameOf = (node) => {
      const inside = new Set()
      for (let at = node; at; at = upOf(at)) {
        if (at.parentElement) continue
        if (at.getRootNode().host) inside.add('shadow')
        else if (at.ownerDocument.defaultView && at.ownerDocument.defaultView.frameElement) inside.add('frame')
      }
      return node.localName + [...inside].map((each) => ' in ' + each).join('')
    }
    const hit = (x, y) => {
      let at = document.elementFromPoint(x, y)
      for (;;) {
        if (!at) return null
        let next = null
        if (at.shadowRoot) {
          next = at.shadowRoot.elementFromPoint(x, y)
          if (next === at || (next && next.getRootNode() !== at.shadowRoot)) next = null
        }
        const page = next ? null : inner(at)
        if (page) {
          const box = at.getBoundingClientRect()
          x -= box.x + at.clientLeft
          y -= box.y + at.clientTop
          next = page.elementFromPoint(x, y)
        }
        if (!next) return at
        at = next
      }
    }
    const layer = []
    const open = (root) => {
      for (const node of root.querySelectorAll('*')) {
        const kind = node.matches(':popover-open') ? 'popover' : node.matches(':modal') ? (node.localName === 'dialog' ? 'dialog' : 'fullscreen') : node.matches(':fullscreen') ? 'fullscreen' : ''
        if (kind && idOf(node) > 0) layer.push({ id: idOf(node), kind, what: nameOf(node) })
        if (node.shadowRoot) open(node.shadowRoot)
        const page = inner(node)
        if (page) open(page)
      }
    }
    open(document)
    const grid = [], names = {}
    let began = performance.now()
    for (let y = ${GRID / 2}; y < H; y += ${GRID}) for (let x = ${GRID / 2}; x < W; x += ${GRID}) {
      const node = known(hit(x, y))
      const id = idOf(node)
      grid.push(id > 0 ? id : 0)
      if (id > 0 && !names[id]) names[id] = nameOf(node)
      if (performance.now() - began > ${SLICE_MS}) {
        await new Promise((done) => setTimeout(done))
        began = performance.now()
      }
    }
    return { doc: of, width: W, height: H, grid, layer, names, scrolled: Math.min(performance.now() - rolledAt, 1e9) }
  }`
