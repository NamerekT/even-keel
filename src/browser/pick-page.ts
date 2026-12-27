import { SCROLL_HASH, type Box, type PlaceAnchor, type PlaceBlockAround, type PlaceMark, type PlaceSpot } from './place.js'
import { PASSWORD } from './in-page.js'
import { NAMED } from './person-page.js'
import { WHERE } from './where-page.js'

/** What runs in a page to pick a place and to find it again (BTN-2222), as text for the reason of `in-page.ts`. */

/** How a selector goes on into the page of a frame, in the words of the library that `tab_act` runs. */
export const INTO_FRAME = ' >> internal:control=enter-frame >> '
/** Elements looked at for one area: a page of a hundred thousand would stand still. */
const MAX_WALK = 30_000
/** Nodes held in the page for picks that may be marks by now. */
const MAX_KEPT = 200

/** All in the coordinates of the main frame, through shadow trees and frames of the same site. */
export const FOUND = `
  ${NAMED}
  const KEPT = Symbol.for('even-keel.places')
  const cross = (a, b) => {
    const [x, y] = [Math.max(a.x, b.x), Math.max(a.y, b.y)]
    return { x, y, width: Math.max(Math.min(a.x + a.width, b.x + b.width) - x, 0), height: Math.max(Math.min(a.y + a.height, b.y + b.height) - y, 0) }
  }
  const upOf = (element) => element.assignedSlot || element.parentElement || element.getRootNode().host || null
  const holds = (outer, inner) => {
    for (let at = inner; at; at = at.parentElement || at.getRootNode().host) if (at === outer) return true
    return false
  }
  const frameOf = (element) => {
    const view = element.ownerDocument.defaultView
    return view === window ? null : view.frameElement
  }
  const boxOf = (element, from = element) => {
    const { x, y, width, height } = from.getBoundingClientRect()
    const box = { x, y, width, height }
    for (let frame = frameOf(element); frame; frame = frameOf(frame)) {
      const outer = frame.getBoundingClientRect()
      box.x += outer.x + frame.clientLeft
      box.y += outer.y + frame.clientTop
    }
    return box
  }
  /** Of a text its words alone: its block is as wide as the page. */
  const tightOf = (element) => {
    if (element.matches(PRESSED) || isField(element) || !element.firstChild || element.localName === 'svg') return boxOf(element)
    const range = element.ownerDocument.createRange()
    range.selectNodeContents(element)
    return boxOf(element, range)
  }
  /** The part of the page the element can be seen in: its window and every box around it that cuts what sticks out. */
  const windowOf = (element) => {
    let box = { x: 0, y: 0, width: innerWidth, height: innerHeight }
    for (let at = element; at; ) {
      const style = at.ownerDocument.defaultView.getComputedStyle(at)
      const up = style.position === 'fixed' ? null : upOf(at)
      if (up) {
        const root = up === up.ownerDocument.body || up === up.ownerDocument.documentElement
        if (!root && up.ownerDocument.defaultView.getComputedStyle(up).overflow !== 'visible') box = cross(box, boxOf(up))
      } else if (frameOf(at)) box = cross(box, boxOf(frameOf(at)))
      at = up || frameOf(at)
    }
    return box
  }
  const deepest = (x, y) => {
    let root = document
    let element = null
    for (;;) {
      const next = root.elementFromPoint(x, y)
      if (!next || next === element) return element
      element = next
      if (next.shadowRoot) root = next.shadowRoot
      else if (next.localName === 'iframe' && next.contentDocument) {
        const box = next.getBoundingClientRect()
        x -= box.x + next.clientLeft
        y -= box.y + next.clientTop
        root = next.contentDocument
      } else return element
    }
  }
  /** What a person means by a point: the thing itself, or the button whose only word or picture it is. */
  const meant = (x, y) => {
    const hit = deepest(x, y)
    if (!hit) return null
    const element = hit.closest('svg') || hit
    const pressed = pressedAt(element)
    if (!pressed || pressed === element || isField(element) || !holds(pressed, element)) return element
    const [own, whole] = [tidy(element.innerText), tidy(pressed.innerText)]
    return own === whole || (own === '' && !/^(img|video|canvas|picture)$/.test(element.localName)) ? pressed : element
  }
  const addressOf = () => location.href.replace(${SCROLL_HASH}, '')
  /** Not the text itself: it goes to other machines and is kept there. */
  const signOf = (element) => {
    const text = tidy(nameOf(element))
    if (text === '' || text.length > 200) return ''
    let hash = 0x811c9dc5
    for (let at = 0; at < text.length; at++) hash = Math.imul(hash ^ text.charCodeAt(at), 0x01000193)
    return (hash >>> 0).toString(36)
  }
  const kept = () => window[KEPT] || (window[KEPT] = new Map())
  /** Of a form too, whose field may take the name of its own \`getRootNode\`. */
  const rootOf = (element) => Node.prototype.getRootNode.call(element)
  const upIn = (element) => element.parentElement || rootOf(element).host || frameOf(element)
  /** The blocks that hold all of the nodes, the nearest first: they stand when the nodes are drawn anew. */
  const blocksAround = (nodes) => {
    const chains = nodes.map((node) => {
      const chain = []
      for (let at = node; at; at = upIn(at)) chain.push(at)
      return chain
    })
    return chains[0].filter((each) => (nodes.length > 1 || each !== nodes[0]) && !/^(inline|contents)$/.test(each.ownerDocument.defaultView.getComputedStyle(each).display) && chains.every((chain) => chain.includes(each)))
  }
  const atIn = (block, box) => {
    const of = boxOf(block)
    return [box.x - of.x, box.y - of.y, box.width, box.height]
  }
  /** What the page holds of a place: its nodes, the blocks around them with its box in each, and what of their kinds is there. */
  const remember = (nodes, box) => {
    const blocks = blocksAround(nodes).map((element) => ({ element, at: atIn(element, box) }))
    const kinds = [...new Set(nodes.map((each) => CSS.escape(each.localName)))].join()
    const trees = new Set(blocks.flatMap(({ element }) => [rootOf(element), element.shadowRoot].filter(Boolean)))
    return { nodes, blocks, kinds, old: new WeakSet([...trees].flatMap((tree) => [...tree.querySelectorAll(kinds)])), redrawn: false }
  }`

const PICKED = `
  const only = (root, selector) => {
    try {
      return root.querySelectorAll(selector).length === 1
    } catch {
      return false
    }
  }
  /** Ways to name an element by itself, the ones that say most first. */
  const waysOf = (element) => {
    const tag = CSS.escape(element.localName)
    const ways = []
    if (element.id && element.id.length <= 60 && !/\\d{3,}|^[:\\u00ab_]/.test(element.id)) ways.push('#' + CSS.escape(element.id))
    for (const name of ['data-testid', 'data-test', 'name', 'aria-label', 'placeholder', 'alt', 'title', 'href', 'type', 'role']) {
      const value = element.getAttribute(name)
      if (value && value.length <= 60 && !/["\\\\\\n\\r\\f]/.test(value)) ways.push(tag + '[' + name + '="' + value + '"]')
    }
    const classes = [...element.classList].filter((each) => each.length <= 40 && !/\\d{3,}|[^\\w-]/.test(each)).slice(0, 3)
    for (const each of classes) ways.push(tag + '.' + CSS.escape(each))
    if (classes.length > 1) ways.push(tag + classes.map((each) => '.' + CSS.escape(each)).join(''))
    return ways
  }
  const stepOf = (element) => {
    const beside = [...(element.parentElement || element.getRootNode()).children].filter((each) => each.localName === element.localName)
    return CSS.escape(element.localName) + (beside.length === 1 ? '' : ':nth-of-type(' + (beside.indexOf(element) + 1) + ')')
  }
  const wholeWay = (element) => {
    let way = stepOf(element)
    for (let at = element.parentElement; at; at = at.parentElement) way = stepOf(at) + ' > ' + way
    return way
  }
  const shortWay = (element) => {
    const root = rootOf(element)
    const own = [...waysOf(element), CSS.escape(element.localName)]
    const found = own.find((each) => only(root, each))
    if (found) return found
    let way = stepOf(element)
    for (let at = element.parentElement; at; at = at.parentElement) {
      if (only(root, way)) return way
      for (const outer of waysOf(at)) {
        if (!only(root, outer)) continue
        const inside = [...own.map((each) => outer + ' ' + each), outer + ' > ' + way].find((each) => only(root, each))
        if (inside) return inside
      }
      way = stepOf(at) + ' > ' + way
    }
    return way
  }
  /** The trees around the element, outermost first: \`path\` finds it again, \`on\` is the same for a step of the agent. */
  const pathOf = (element, wayOf) => {
    const path = []
    let on = ''
    for (let at = element; at; ) {
      const way = wayOf(at)
      path.unshift(way)
      on = way + on
      const root = rootOf(at)
      const frame = root.host ? null : frameOf(at)
      if (root.host) on = ' >> ' + on
      else if (frame) on = ${JSON.stringify(INTO_FRAME)} + on
      at = root.host || frame
    }
    return { path, on }
  }
  const HEADING = /^h[1-6]$/
  const ROLES = { a: 'link', area: 'link', button: 'button', summary: 'button', select: 'combobox', textarea: 'textbox', img: 'img', svg: 'img', p: 'paragraph', li: 'listitem', ul: 'list', ol: 'list', nav: 'navigation', main: 'main', header: 'banner', footer: 'contentinfo', aside: 'complementary', form: 'form', table: 'table', tr: 'row', td: 'cell', th: 'columnheader', dialog: 'dialog', body: 'document' }
  const INPUTS = { checkbox: 'checkbox', radio: 'radio', range: 'slider', button: 'button', submit: 'button', reset: 'button', image: 'button', number: 'spinbutton', search: 'searchbox', file: 'file field', color: 'color field' }
  const roleOf = (element) => {
    const said = tidy(element.getAttribute('role')).split(' ')[0]
    if (said) return said.slice(0, 40)
    if (HEADING.test(element.localName)) return 'heading'
    if (element.localName === 'input') return INPUTS[element.type] || 'textbox'
    return ROLES[element.localName] || element.localName
  }
  const RAW = 5000
  const wordsOf = (element) => {
    if (!isField(element)) return (tidy(element.innerText) || nameOf(element) || '').slice(0, RAW)
    mark(element)
    const held = element.localName === 'select' ? [...element.selectedOptions].map((each) => each.text).join(', ') : element.isContentEditable ? element.innerText : element.value
    const value = element.hasAttribute('${PASSWORD}') ?(held ? '\\u2022\\u2022\\u2022' : '') : tidy(held)
    return [nameOf(element) || '', value].filter((each) => each !== '').join(': ').slice(0, RAW)
  }
  const stepsTo = (element) => ({ path: pathOf(element, shortWay).path, whole: pathOf(element, wholeWay).path, tag: element.localName })
  const nodeOf = (element) => {
    const steps = stepsTo(element)
    const weak = /:nth-of-type\\(\\d+\\)$/.test(steps.path[steps.path.length - 1]) && [...tidy(nameOf(element))].length <= 2
    return { ...steps, name: signOf(element), ...(weak && { weak }) }
  }
  const keep = (id, nodes, box) => {
    const all = kept()
    const held = remember(nodes, box)
    all.set(id, held)
    for (const old of all.keys()) {
      if (all.size <= ${MAX_KEPT}) break
      all.delete(old)
    }
    const [block] = held.blocks
    return block && { ...stepsTo(block.element), box: block.at }
  }
  const half = (part, box) => part.width * part.height > 0 && part.width * part.height >= (box.width * box.height) / 2
  /** The things a person sees in the area: what can be pressed or filled, headings, pictures and texts, none on top of them. */
  const inside = (area) => {
    const taken = []
    const known = new Set()
    let looked = 0
    const walk = (root) => {
      for (const element of root.querySelectorAll('*')) {
        if (++looked > ${MAX_WALK}) return
        if (element.shadowRoot) walk(element.shadowRoot)
        else if (element.localName === 'iframe' && element.contentDocument) walk(element.contentDocument)
        const pressed = element.matches(PRESSED)
        const text = () => [...element.childNodes].some((each) => each.nodeType === 3 && each.data.trim() !== '')
        const picture = element.localName === 'img' || (element.localName === 'svg' && nameOf(element) !== null)
        if (element.ownerSVGElement || !(pressed || isField(element) || HEADING.test(element.localName) || picture || text())) continue
        const box = tightOf(element)
        if (!half(cross(box, area), box) || !element.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue
        let within = false
        for (let at = upOf(element); at && !within; at = upOf(at)) within = known.has(at)
        if (within && !pressed) continue
        const seen = cross(cross(box, area), windowOf(element))
        if (!half(seen, box)) continue
        const top = deepest(seen.x + seen.width / 2, seen.y + seen.height / 2)
        if (top && !holds(element, top) && !holds(top, element) && getComputedStyle(element).pointerEvents !== 'none') continue
        known.add(element)
        taken.push({ element, box })
      }
    }
    walk(document)
    return taken
  }`

export interface PickAsk {
  id: string
  x: number
  y: number
  area?: { width: number; height: number }
}

/** A node as the page tells it; `whole` — its path by order alone, which names nothing. */
type RawNode = PlaceAnchor['nodes'][number] & { whole: string[] }
type RawAround = PlaceBlockAround & { whole: string[] }

/** What the page itself says of a place, not scrubbed yet. */
export interface RawPlace {
  url: string
  title: string
  scroll: { x: number; y: number }
  page: { width: number; height: number }
  box: Box
  /** What stands around it, outermost first. */
  where: string[]
  /** The short selector and the whole one, for an element. */
  on: string[]
  role: string
  text: string
  items: Array<{ role: string; text: string; on: string }>
  more: number
  anchor: Omit<PlaceAnchor, 'nodes' | 'around'> & { nodes: RawNode[]; around?: RawAround }
}

/** Finds the place, holds its nodes under the id and tells of it; `null` — there is nothing to point at. */
export const pick = (ask: PickAsk, maxItems: number) => `(() => {
  ${FOUND}
  ${PICKED}
  ${WHERE}
  const { id, x, y, area } = ${JSON.stringify(ask)}
  const page = { width: innerWidth, height: innerHeight }
  const common = { url: location.href, title: document.title, scroll: { x: Math.round(scrollX), y: Math.round(scrollY) }, page }
  if (!area) {
    const element = meant(x, y)
    if (!element) return null
    const around = keep(id, [element], boxOf(element))
    const box = cross(boxOf(element), windowOf(element))
    const anchor = { url: addressOf(), tight: false, nodes: [nodeOf(element)], left: [0, 0], top: [0, 0], right: [0, 0], bottom: [0, 0], around }
    return { ...common, box, where: whereOf([element]), on: [pathOf(element, shortWay).on, pathOf(element, wholeWay).on], role: roleOf(element), text: wordsOf(element), items: [], more: 0, anchor }
  }
  const box = cross({ x, y, ...area }, { x: 0, y: 0, ...page })
  if (box.width === 0 || box.height === 0) return null
  const found = inside(box)
  if (found.length === 0) {
    const element = deepest(box.x + box.width / 2, box.y + box.height / 2) || document.documentElement
    found.push({ element, box: boxOf(element), empty: true })
  }
  const side = { left: (each) => each.x, top: (each) => each.y, right: (each) => each.x + each.width, bottom: (each) => each.y + each.height }
  const nodes = []
  const edges = {}
  for (const [name, of] of Object.entries(side)) {
    const sign = name === 'left' || name === 'top' ? 1 : -1
    const last = found.reduce((best, each) => (of(each.box) * sign < of(best.box) * sign ? each : best))
    if (!nodes.includes(last.element)) nodes.push(last.element)
    edges[name] = [nodes.indexOf(last.element), of(box) - of(last.box)]
  }
  const around = keep(id, nodes, box)
  const items = found.filter((each) => !each.empty)
  const said = items.slice(0, ${maxItems}).map(({ element }) => {
    const role = roleOf(element)
    return { role: ROLES[element.localName] || role !== element.localName ? role : 'text', text: wordsOf(element), on: pathOf(element, shortWay).on }
  })
  const where = items.length > 0 ? whereOf(items.map(({ element }) => element)) : whereAt(found[0].element, box.y + box.height / 2)
  return { ...common, box, where, on: [], role: '', text: '', items: said, more: items.length - said.length, anchor: { url: addressOf(), tight: items.length > 0, nodes: nodes.map(nodeOf), ...edges, around } }
})()`

/**
 * Whether the selector finds the element the place `id` was picked at, and no other: as `tab_act` reads it, a tree a
 * part, open shadow trees looked through. Run where `pick` ran, the only place that sees what it kept.
 */
export const reachesCode = (selector: string, id: string) => `(() => {
  const all = (root, selector) => {
    const found = [...root.querySelectorAll(selector)]
    for (const element of root.querySelectorAll('*')) if (element.shadowRoot) found.push(...all(element.shadowRoot, selector))
    return found
  }
  let roots = [document]
  const frames = ${JSON.stringify(selector.split(INTO_FRAME).map((frame) => frame.split(' >> ')))}
  let found = []
  for (const [index, trees] of frames.entries()) {
    for (const tree of trees) {
      found = [...new Set(roots.flatMap((root) => all(root, tree)))]
      roots = found.map((each) => each.shadowRoot || each)
    }
    if (index < frames.length - 1) roots = found.flatMap((each) => each.contentDocument || [])
  }
  const kept = window[Symbol.for('even-keel.places')]
  return found.length === 1 && kept !== undefined && kept.has(${JSON.stringify(id)}) && kept.get(${JSON.stringify(id)}).nodes[0] === found[0]
})()`

export const PLACED = `
  const reach = ({ path, tag }) => {
    let root = document
    for (const [index, selector] of path.entries()) {
      let element = null
      try {
        element = root ? root.querySelector(selector) : null
      } catch {}
      if (!element) return null
      if (index === path.length - 1) return element.localName === tag ? element : null
      root = element.shadowRoot || element.contentDocument
    }
    return null
  }
  const again = (node) => {
    const element = reach(node)
    return element && signOf(element) === node.name ? element : null
  }
  const boxIn = (block, [x, y, width, height]) => {
    const of = boxOf(block)
    return { x: of.x + x, y: of.y + y, width, height }
  }
  /** Something of the nodes' kinds stands at the place that was not there when they were held: drawn anew, not taken away. */
  const anew = (block, { kinds, old }, box) =>
    [block, block.shadowRoot].some((tree) => tree && [...tree.querySelectorAll(kinds)].some((each) => {
      if (old.has(each)) return false
      const over = cross(boxOf(each), box)
      return over.width > 0 && over.height > 0
    }))
  /** The block that stands for the nodes that are gone, with the place's box in it. */
  const standIn = ({ id, anchor }, held, found) => {
    if (held) {
      const block = held.blocks.find(({ element }) => element.isConnected && element.ownerDocument.defaultView)
      if (!block) return null
      const box = boxIn(block.element, block.at)
      held.redrawn = held.redrawn || anew(block.element, held, box)
      return held.redrawn ? { element: block.element, box } : null
    }
    // A new document: only nodes that nothing else could prove are taken on the word of their block.
    if (!anchor.around || anchor.nodes.some((node, index) => !found[index] && !node.weak)) return null
    const element = reach(anchor.around)
    if (!element) return null
    const box = boxIn(element, anchor.around.box)
    const blocks = [element, ...blocksAround([element])].map((each) => ({ element: each, at: atIn(each, box) }))
    kept().set(id, { nodes: [], blocks, redrawn: true })
    return { element, box }
  }
  const spanOf = (anchor, nodes) => {
    const boxes = nodes.map((each) => (anchor.tight ? tightOf(each) : boxOf(each)))
    const at = ([node, shift], side) => shift + (side === 'x' || side === 'y' ? boxes[node][side] : side === 'right' ? boxes[node].x + boxes[node].width : boxes[node].y + boxes[node].height)
    const [x, y] = [at(anchor.left, 'x'), at(anchor.top, 'y')]
    return { x, y, width: at(anchor.right, 'right') - x, height: at(anchor.bottom, 'bottom') - y }
  }
  const visible = (element) => element.checkVisibility({ visibilityProperty: true })
  const placed = (mark) => {
    const { id, anchor } = mark
    const here = addressOf() === anchor.url
    const held = kept().get(id)
    const found = anchor.nodes.map((node, index) => {
      const own = held && held.nodes[index]
      if (own && own.isConnected && own.ownerDocument.defaultView && (here || signOf(own) === node.name)) return own
      // What only its order tells apart is not looked for: a like one may stand there by chance.
      return here && !node.weak && !(held && held.redrawn) ? again(node) : null
    })
    if (found.includes(null)) {
      const block = here ? standIn(mark, held, found) : null
      if (!block || !visible(block.element)) return null
      // What a block cuts off its content it cuts off the place too.
      const cuts = block.element !== block.element.ownerDocument.body && block.element !== block.element.ownerDocument.documentElement && getComputedStyle(block.element).overflow !== 'visible'
      const window_ = windowOf(block.element)
      return { box: block.box, seen: cross(block.box, cuts ? cross(window_, boxOf(block.element)) : window_), node: block.element, stands: true }
    }
    if (!found.every(visible)) return null
    const box = spanOf(anchor, found)
    if (box.width <= 0 || box.height <= 0) return null
    // The box as it is now goes into the blocks, for when the nodes are drawn anew.
    if (held && found.every((each, index) => each === held.nodes[index])) {
      for (const block of held.blocks) if (block.element.isConnected) block.at = atIn(block.element, box)
    } else kept().set(id, remember(found, box))
    return { box, seen: cross(box, windowOf(found[0])), node: found[0] }
  }`

export interface Placed {
  under: Box | null
  spots: PlaceSpot[]
}

/** A page that draws nothing has no next frame: it is read as it is after this. */
const FRAME_MS = 100

/**
 * Where the marks are now, and the box of what is under the point. Read in the page's next frame: Chromium scrolls and
 * draws the picture first and tells the page after, so at once it would answer with the scroll of before, and no other
 * picture may come to ask again.
 */
export const placed = (at: { x: number; y: number } | null, marks: readonly PlaceMark[]) => `(async () => {
  await new Promise((resolve) => {
    setTimeout(resolve, ${FRAME_MS})
    requestAnimationFrame(resolve)
  })
  ${FOUND}
  ${PLACED}
  const at = ${JSON.stringify(at)}
  const element = at && meant(at.x, at.y)
  const round = (box) => ({ x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) })
  const spots = ${JSON.stringify(marks)}.map((mark) => {
    const found = placed(mark)
    if (!found) return { id: mark.id, box: null, seen: false }
    const seen = found.seen.width > 0 && found.seen.height > 0
    return { id: mark.id, box: round(seen ? found.seen : found.box), seen }
  })
  return { under: element ? round(cross(boxOf(element), windowOf(element))) : null, spots }
})()`

/** Brings a marked place into sight, unless it is there whole. */
export const showPlace = (mark: PlaceMark) => `(() => {
  ${FOUND}
  ${PLACED}
  const found = placed(${JSON.stringify(mark)})
  if (!found || (found.seen.width >= found.box.width - 1 && found.seen.height >= found.box.height - 1)) return
  found.node.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
  // A block may be far taller than the place in it: the window goes on to the place.
  const now = found.stands && placed(${JSON.stringify(mark)})
  if (now) scrollBy({ top: now.box.y + now.box.height / 2 - innerHeight / 2, behavior: 'instant' })
})()`
