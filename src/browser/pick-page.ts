import type { Box, PlaceAnchor, PlaceMark, PlaceSpot } from './place.js'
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
  const addressOf = () => location.href.replace(/#(?![/!]).*$/, '')
  /** Not the text itself: it goes to other machines and is kept there. */
  const signOf = (element) => {
    const text = tidy(nameOf(element))
    if (text === '' || text.length > 200) return ''
    let hash = 0x811c9dc5
    for (let at = 0; at < text.length; at++) hash = Math.imul(hash ^ text.charCodeAt(at), 0x01000193)
    return (hash >>> 0).toString(36)
  }
  const kept = () => window[KEPT] || (window[KEPT] = new Map())`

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
    const root = element.getRootNode()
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
      const root = at.getRootNode()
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
  const nodeOf = (element) => ({ path: pathOf(element, shortWay).path, whole: pathOf(element, wholeWay).path, tag: element.localName, name: signOf(element) })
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
  anchor: Omit<PlaceAnchor, 'nodes'> & { nodes: RawNode[] }
}

/** Finds the place, holds its nodes under the id and tells of it; `null` — there is nothing to point at. */
export const pick = (ask: PickAsk, maxItems: number) => `(() => {
  ${FOUND}
  ${PICKED}
  ${WHERE}
  const { id, x, y, area } = ${JSON.stringify(ask)}
  const page = { width: innerWidth, height: innerHeight }
  const common = { url: location.href, title: document.title, scroll: { x: Math.round(scrollX), y: Math.round(scrollY) }, page }
  const keep = (nodes) => {
    const all = kept()
    all.set(id, nodes)
    for (const old of all.keys()) {
      if (all.size <= ${MAX_KEPT}) break
      all.delete(old)
    }
  }
  if (!area) {
    const element = meant(x, y)
    if (!element) return null
    keep([element])
    const box = cross(boxOf(element), windowOf(element))
    const anchor = { url: addressOf(), tight: false, nodes: [nodeOf(element)], left: [0, 0], top: [0, 0], right: [0, 0], bottom: [0, 0] }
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
  keep(nodes)
  const items = found.filter((each) => !each.empty)
  const said = items.slice(0, ${maxItems}).map(({ element }) => {
    const role = roleOf(element)
    return { role: ROLES[element.localName] || role !== element.localName ? role : 'text', text: wordsOf(element), on: pathOf(element, shortWay).on }
  })
  const where = items.length > 0 ? whereOf(items.map(({ element }) => element)) : whereAt(found[0].element, box.y + box.height / 2)
  return { ...common, box, where, on: [], role: '', text: '', items: said, more: items.length - said.length, anchor: { url: addressOf(), tight: items.length > 0, nodes: nodes.map(nodeOf), ...edges } }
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
  return found.length === 1 && kept !== undefined && kept.has(${JSON.stringify(id)}) && kept.get(${JSON.stringify(id)})[0] === found[0]
})()`

export const PLACED = `
  const again = ({ path, tag, name }) => {
    let root = document
    for (const [index, selector] of path.entries()) {
      let element = null
      try {
        element = root ? root.querySelector(selector) : null
      } catch {}
      if (!element) return null
      if (index === path.length - 1) return element.localName === tag && signOf(element) === name ? element : null
      root = element.shadowRoot || element.contentDocument
    }
    return null
  }
  const nodesOf = ({ id, anchor }) => {
    const here = addressOf() === anchor.url
    const held = kept().get(id) || []
    const found = anchor.nodes.map((node, index) => {
      const own = held[index]
      if (own && own.isConnected && own.ownerDocument.defaultView && (here || signOf(own) === node.name)) return own
      return here ? again(node) : null
    })
    if (found.includes(null)) return null
    kept().set(id, found)
    return found
  }
  const placed = (mark) => {
    const nodes = nodesOf(mark)
    if (!nodes || nodes.some((each) => !each.checkVisibility({ visibilityProperty: true }))) return null
    const boxes = nodes.map((each) => (mark.anchor.tight ? tightOf(each) : boxOf(each)))
    const at = ([node, shift], side) => shift + (side === 'x' || side === 'y' ? boxes[node][side] : side === 'right' ? boxes[node].x + boxes[node].width : boxes[node].y + boxes[node].height)
    const { left, top, right, bottom } = mark.anchor
    const [x, y] = [at(left, 'x'), at(top, 'y')]
    const box = { x, y, width: at(right, 'right') - x, height: at(bottom, 'bottom') - y }
    return box.width > 0 && box.height > 0 ? { box, seen: cross(box, windowOf(nodes[0])), node: nodes[0] } : null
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
})()`
