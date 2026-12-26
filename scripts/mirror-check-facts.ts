/**
 * What `scripts/mirror-check.ts` reads of a mirrored page, by one and the same code in the page and in the mirror: both
 * give their elements the same ids. As text, for the reason of `src/browser/in-page.ts`.
 */

export interface Item {
  id: number
  /** The element around it, out of a shadow root and a frame too; 0 — none. */
  up: number
  tag: string
  /** `button#menu.wide "Menu"`, for a person to find it. */
  name: string
  /** What it stands in, the nearest first: `shadow`, `frame`. */
  inside: string[]
  /** In the coordinates of the outermost page. */
  x: number
  y: number
  w: number
  h: number
  /** Its own text, without that of the elements in it. */
  text: string
  /** What a field holds, a box is ticked, a picture is there. */
  state: string
  /** How far its own content is scrolled. */
  left: number
  top: number
  /** It is in view, not above or below it. */
  seen: boolean
  /** An animation runs on it or around it, begun on each side at a time of its own. */
  moves: boolean
}

export interface Facts {
  width: number
  height: number
  /** Every one that shows, out of view too. */
  items: Item[]
  /** The elements in the browser's top layer: `popover`, `dialog`, `fullscreen`. */
  layer: Array<{ id: number; kind: string }>
  /** By points of a grid over the view, row by row: the element on top; `null` — an edge runs there. */
  grid: Array<number | null>
  /** Elements in view the recorder knows nothing of: only the page has them. */
  untold: Item[]
  /** How long the reading took in the page, ms: the elements, then the grid. */
  took: [number, number]
}

/** A press an explorer may make, found where a person sees it: in the mirror. */
export interface Target {
  id: number
  name: string
  label: string
  kind: string
  x: number
  y: number
}

/** The distance of the grid's points, px, and how far around each the element must be the same. */
export const GRID = 40
const AROUND = 3

const HELPERS = String.raw`
  const handle = globalThis[Symbol.for('even-keel.mirror')]
  if (!handle || !handle.idOf) return null
  const { idOf } = handle
  const top = handle.document()
  const view = top.defaultView
  const W = view.innerWidth, H = view.innerHeight
  const inner = (node) => { if (node.localName !== 'iframe' && node.localName !== 'frame') return null; try { return node.contentDocument } catch { return null } }
  const quiet = (text, most) => text.replace(/\s+/g, ' ').trim().slice(0, most)
  const nameOf = (node) => {
    const classes = quiet(node.getAttribute('class') || '', 60).split(' ').filter(Boolean).slice(0, 2)
    const label = quiet(node.getAttribute('aria-label') || (node.childElementCount === 0 ? node.textContent : '') || '', 30)
    return node.localName + (node.id ? '#' + node.id : '') + classes.map((each) => '.' + each).join('') + (label ? ' "' + label + '"' : '')
  }
  const SKIPPED = new Set(['script', 'style', 'head', 'noscript', 'template', 'link', 'meta', 'title', 'br', 'wbr', 'option', 'optgroup', 'source', 'track', 'param', 'defs', 'symbol', 'clippath', 'mask'])
  /** Every element that has a box, the deepest too: take(node, dx, dy, inside, up). */
  const walk = (take) => {
    const into = (parent, dx, dy, inside, up) => {
      for (let node = parent.firstElementChild; node; node = node.nextElementSibling) {
        if (SKIPPED.has(node.localName.toLowerCase())) continue
        const shown = node.checkVisibility()
        if (!shown && (!node.ownerDocument.defaultView || node.ownerDocument.defaultView.getComputedStyle(node).display !== 'contents')) continue
        const id = idOf(node)
        if (shown) take(node, dx, dy, inside, up)
        const next = id > 0 ? id : up
        // What is inside a canvas or a video is only for a browser without them.
        if (node.localName === 'canvas' || node.localName === 'video' || node.localName === 'audio' || node.localName === 'object') continue
        if (node.shadowRoot) into(node.shadowRoot, dx, dy, ['shadow', ...inside], next)
        const page = inner(node)
        if (page && page.documentElement) {
          const box = node.getBoundingClientRect()
          into(page, dx + box.x + node.clientLeft, dy + box.y + node.clientTop, ['frame', ...inside], next)
        }
        into(node, dx, dy, inside, next)
      }
    }
    into(top, 0, 0, [], 0)
  }
  /** The nearest around it the recorder knows; the page's background is one, whether it is the body or the root. */
  const known = (node) => {
    while (node && !(idOf(node) > 0)) node = node.parentElement || node.getRootNode().host || (node.ownerDocument.defaultView && node.ownerDocument.defaultView.frameElement) || null
    return node && node.localName === 'body' ? node.ownerDocument.documentElement : node
  }
  /** The element on top of the point, the deepest of roots and frames. */
  const hit = (x, y) => {
    let at = top.elementFromPoint(x, y)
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
  }`

/** Gives `Facts`; `null` — nothing is mirrored here. */
export const FACTS = `(() => {${HELPERS}
  const began = performance.now()
  const items = [], untold = [], layer = []
  const moving = new Set()
  const notes = (root) => { for (const each of root.getAnimations ? root.getAnimations() : []) if (each.playState === 'running' && each.effect && each.effect.target) moving.add(each.effect.target) }
  notes(top)
  const roots = new Set([top])
  const isMoving = (node) => {
    for (let at = node; at; at = at.parentElement || at.getRootNode().host || null) if (moving.has(at)) return true
    return false
  }
  const stateOf = (node) => {
    const tag = node.localName
    if (tag === 'img') return node.complete && node.naturalWidth > 0 ? 'loaded' : 'empty'
    if (tag === 'input') return /^(checkbox|radio)$/.test(node.type) ? (node.indeterminate ? 'half ticked' : node.checked ? 'ticked' : 'not ticked') : /^(password|file|hidden)$/.test(node.type) ? '' : 'holds ' + quiet(node.value, 60)
    if (tag === 'textarea') return 'holds ' + quiet(node.value, 60)
    return tag === 'select' ? 'chosen ' + node.selectedIndex : ''
  }
  walk((node, dx, dy, inside, up) => {
    const box = node.getBoundingClientRect()
    const [x, y, w, h] = [box.x + dx, box.y + dy, box.width, box.height]
    const kind = node.hasAttribute('data-even-keel-fullscreen') ? 'fullscreen' : node.matches(':popover-open') ? 'popover' : node.matches(':modal') ? (node.localName === 'dialog' ? 'dialog' : 'fullscreen') : node.matches(':fullscreen') ? 'fullscreen' : ''
    const id = idOf(node)
    const root = node.getRootNode()
    if (!roots.has(root)) { roots.add(root); notes(root) }
    if (kind) layer.push({ id, kind })
    if (w < 2 || h < 2) return
    const seen = x + w > 1 && y + h > 1 && x < W - 1 && y < H - 1
    if (!seen && !(id > 0)) return
    if (!node.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return
    let text = ''
    for (let each = node.firstChild; each; each = each.nextSibling) if (each.nodeType === 3) text += each.data
    ;(id > 0 ? items : untold).push({ id, up, tag: node.localName, name: nameOf(node), inside, x, y, w, h, text: quiet(text, 120), state: stateOf(node), left: node.scrollLeft, top: node.scrollTop, seen, moves: moving.size > 0 && isMoving(node) })
  })
  const walked = performance.now()
  const grid = []
  for (let y = ${GRID / 2}; y < H; y += ${GRID}) for (let x = ${GRID / 2}; x < W; x += ${GRID}) {
    const at = known(hit(x, y))
    const same = [[-${AROUND}, -${AROUND}], [${AROUND}, -${AROUND}], [-${AROUND}, ${AROUND}], [${AROUND}, ${AROUND}]].every(([dx, dy]) => known(hit(x + dx, y + dy)) === at)
    grid.push(same ? (at ? idOf(at) : 0) : null)
  }
  return { width: W, height: H, items, layer, grid, untold, took: [walked - began, performance.now() - walked] }
})()`

/** What an element of this id is here, in words: why it is not seen. */
export const stateOf = (id: number): string => `(() => {${HELPERS}
  const node = handle.nodeOf(${id})
  if (!node || node.nodeType !== 1) return 'no such element'
  if (!node.isConnected) return 'out of the document'
  const { display, visibility, opacity } = node.ownerDocument.defaultView.getComputedStyle(node)
  const box = node.getBoundingClientRect()
  if (display === 'none') return 'display: none'
  if (!node.checkVisibility()) return 'inside a hidden element'
  if (visibility !== 'visible') return 'visibility: ' + visibility
  if (!node.checkVisibility({ opacityProperty: true })) return 'transparent'
  return 'at ' + [box.x, box.y].map(Math.round).join(',') + ' ' + [box.width, box.height].map(Math.round).join('×')
})()`

const PRESSED = 'button, summary, [role=button], [role=tab], [role=combobox], [role=menuitem], [role=switch], [aria-haspopup], [aria-expanded], [popovertarget], input:not([type=hidden]):not([type=file]):not([type=submit]):not([type=image]), textarea, label, [contenteditable=""], [contenteditable=true]'

/** Everything in view that opens, switches or takes text when it is pressed, never what leads away from `page` or sends a form. */
export const targetsOf = (page: string): string => `(() => {${HELPERS}
  const home = ${JSON.stringify(page.replace(/#.*/, ''))}
  const found = []
  walk((node, dx, dy) => {
    const id = idOf(node)
    if (!(id > 0) || !node.matches(${JSON.stringify(PRESSED)}) || node.matches(':disabled, [aria-disabled=true]')) return
    const link = node.closest('a[href]')
    if (link && !/^#|^javascript:/.test(link.getAttribute('href').replace(home, '')) && !node.matches('[aria-haspopup], [aria-expanded], [role=tab]')) return
    if (node.localName === 'button' && node.form && node.type === 'submit') return
    const box = node.getBoundingClientRect()
    const [x, y] = [box.x + dx + box.width / 2, box.y + dy + box.height / 2]
    if (box.width < 4 || box.height < 4 || x < 0 || y < 0 || x >= W || y >= H) return
    if (!node.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return
    let at = hit(x, y)
    while (at && at !== node) at = at.parentElement || at.getRootNode().host || null
    if (!at) return
    const kind = node.matches('[aria-haspopup], [popovertarget], summary, [role=combobox]') ? 'opens' : node.matches('[aria-expanded]') ? 'unfolds' : node.matches('[role=tab], [role=switch]') ? 'switches' : node.matches('input, textarea, [contenteditable]') ? 'field' : 'button'
    found.push({ id, name: nameOf(node), label: quiet([node.getAttribute('aria-label'), node.getAttribute('title'), node.matches('input[type=button], input[type=reset]') ? node.value : '', node.localName === 'textarea' ? '' : node.textContent].filter((each) => typeof each === 'string').join(' '), 80), kind, x, y })
  })
  return found
})()`

/** The middles of the blocks that scroll by themselves. */
export const SCROLLED = `(() => {${HELPERS}
  const found = []
  walk((node, dx, dy) => {
    if (!(idOf(node) > 0) || node.scrollHeight < node.clientHeight + 40 || node.clientHeight < 60 || node.clientWidth < 60 || node === node.ownerDocument.scrollingElement || node.localName === 'textarea') return
    if (!/auto|scroll/.test(node.ownerDocument.defaultView.getComputedStyle(node).overflowY)) return
    const box = node.getBoundingClientRect()
    const [x, y] = [box.x + dx + box.width / 2, box.y + dy + box.height / 2]
    if (x < 0 || y < 0 || x >= W || y >= H) return
    let at = hit(x, y)
    while (at && at !== node) at = at.parentElement || at.getRootNode().host || null
    if (at) found.push({ id: idOf(node), name: nameOf(node), label: '', kind: 'scrolls', x, y })
  })
  return found
})()`
