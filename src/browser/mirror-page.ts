/** What runs in a mirrored page beside its own scripts, as text for the reason of `in-page.ts` (BTN-2369, `docs/browser/mirror.md`). */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { ADDRESS, CARET, DEFINED, FOCUS, FULLSCREEN, POPOVER, ROOM } from './mirror-shape.js'
import { FILLS } from './mirror-filled.js'
import { IS_PASSWORD } from './in-page.js'
import { LOOK_SCRIPT } from './mirror-look-page.js'
import { ROOMS } from './mirror-rooms.js'
import { STATES } from './mirror-states.js'
import { STYLES } from './mirror-styles.js'

/** One message of the page carries no more of a batch than this, characters: a longer one would end the browser. */
const PIECE = 4_000_000
/** A batch waits for the text of a style file no longer than this. */
const FILE_MS = 1_500
/** A document told anew waits for those of its frames no longer than this. */
const FRAMES_MS = 500
/** A scroll of a text field waits this long: more than the browser's least for a timer set deep in others, 4 ms. */
const FIELD_SCROLL_MS = 5
/** Stands for a picture not loaded yet and takes the same room, whatever gives it its size; without an address the browser would write the picture's words instead. */
const EMPTY = `data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='0' height='0'/>`
const HANDLE = `globalThis[Symbol.for('even-keel.mirror')]`

let library: string | undefined
const recorder = (): string => (library ??= readFileSync(join(dirname(createRequire(import.meta.url).resolve('@rrweb/record')), 'record.umd.min.cjs'), 'utf8'))

/** What the page tells with every batch; a batch of no events only tells `pictures`, `failed` or `files`. */
export interface Told {
  doc: string
  full: boolean
  width: number
  height: number
  dark: boolean
  /** What the document's password fields hold now, half typed too. */
  secrets: string[]
  /** A canvas, a video or a frame of another site is in view. */
  pictures: boolean
  failed?: string
  /** The style files whose text the page needs, for `fileOf`: the batches after it wait. */
  files?: string[]
  events: unknown[]
}

/** Records the page through the binding `name`; run again in a page that is recorded already, it starts the mirror anew. */
export const recording = (name: string): string => `(() => {
  if (window !== window.top) return
  const KEY = Symbol.for('even-keel.mirror')
  if (window[KEY]) return void window[KEY].full(true)
  const send = window[${JSON.stringify(name)}]
  if (typeof send !== 'function') return
  delete window[${JSON.stringify(name)}]
  const { stringify } = JSON
  const newDoc = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10)
  let doc = newDoc()
  let events = []
  let whole = null
  let waits = false
  let pictures = false
  /** The page's styles name \`scrollbar-gutter\`: until then no element is asked for it. */
  let gutters = false
  /** Something has changed since the elements were asked last. */
  let stale = false
  const secret = new Set()
  ${IS_PASSWORD}
  /** The batches that wait for the style files asked for. */
  let held = []
  const asked = new Set()
  const tell = (full, list, more) => {
    for (const each of document.querySelectorAll('input[type=password]')) secret.add(each)
    for (const each of secret) if (!each.isConnected) secret.delete(each)
    const secrets = [...secret].map((each) => each.value).filter((value) => value !== '')
    const batch = { doc, full, width: innerWidth, height: innerHeight, dark: matchMedia('(prefers-color-scheme: dark)').matches, secrets, ...more, events: list }
    if (list.length > 0 && asked.size > 0) held.push(batch)
    else post(batch)
  }
  const post = (batch) => {
    const text = stringify({ ...batch, pictures })
    for (let at = 0; ; ) {
      let end = Math.min(at + ${PIECE}, text.length)
      if (end < text.length && /[\\uD800-\\uDBFF]/.test(text[end - 1])) end--
      send((end < text.length ? '+' : '.') + text.slice(at, end))
      if (end >= text.length) return
      at = end
    }
  }
  const flush = () => {
    if (opening) return void (waits = false)
    // Before the batch is closed: what a component draws goes together with its styles.
    styles(drawn)
    drawn.clear()
    tellRooms(events)
    noteStates(events)
    waits = false
    const list = events
    events = []
    if (list.length > 0) tell(false, list)
  }
  const failed = (error) => {
    events = []
    tell(false, [], { failed: String(error).slice(0, 300) })
  }
  // The recorder opens a frame of its own, which would crash the browser's error page: an empty one stands for it.
  if (location.protocol === 'chrome-error:') {
    const element = (id, tagName, childNodes = []) => ({ type: 2, id, tagName, attributes: {}, childNodes })
    const empty = () =>
      tell(true, [
        { type: 4, timestamp: Date.now(), data: { href: location.href, width: innerWidth, height: innerHeight } },
        { type: 2, timestamp: Date.now(), data: { node: { type: 0, id: 1, childNodes: [{ type: 1, id: 2, name: 'html', publicId: '', systemId: '' }, element(3, 'html', [element(4, 'head'), element(5, 'body')])] }, initialOffset: { left: 0, top: 0 } } },
      ])
    window[KEY] = { boxes: () => [], full: empty, stop: () => delete window[KEY] }
    return empty()
  }
  const lib = (() => {
    const module = { exports: {} }
    const exports = module.exports
    const define = undefined
    ;${recorder()}
    ;return module.exports
  })()
  const { record } = lib
  const mirror = record.mirror
  // The mirror shows the very picture the page chose: its screen, and so its choice, may be another.
  const shown = new WeakMap()
  /** Told by their address before they had loaded: the mirror may have asked for it too early. */
  const early = new WeakSet()
  /** The source of a \`picture\` the page chose for its \`img\`: with a size of its own, that is the size of the picture. */
  const sourceOf = (node) => {
    for (const each of node.parentElement.children) {
      if (each === node) return null
      if (each.localName !== 'source' || !each.srcset.trim()) continue
      if (each.type && !/^image\\/(apng|avif|bmp|gif|jpe?g|png|svg\\+xml|webp|x-icon|vnd\\.microsoft\\.icon)$/i.test(each.type.trim())) continue
      if (!each.media || (node.ownerDocument.defaultView || window).matchMedia(each.media).matches) return each
    }
    return null
  }
  const sized = (node, attributes) => {
    if (!node.parentElement || node.parentElement.localName !== 'picture') return
    const source = sourceOf(node)
    const of = source && (source.hasAttribute('width') || source.hasAttribute('height')) ? source : node
    for (const name of ['width', 'height']) attributes[name] = of.getAttribute(name)
  }
  const picture = (node, attributes, isNew) => {
    if (!node || !attributes) return
    if (node.localName === 'source') delete attributes.srcset
    if (node.localName !== 'img') return
    if (isNew || ['src', 'srcset', 'width', 'height'].some((name) => name in attributes)) sized(node, attributes)
    // A new one may have its address from a source alone.
    if (!isNew && !('src' in attributes || 'srcset' in attributes)) return
    delete attributes.srcset
    delete attributes.sizes
    if (node.complete && node.currentSrc) attributes.src = node.currentSrc
    // The page draws the last picture until the next one is there.
    else if (!node.complete && (node.loading === 'lazy' || !attributes.src)) attributes.src = shown.get(node) || ${JSON.stringify(EMPTY)}
    else if (!node.complete) early.add(node)
    // On the picture itself: out of a shadow root or a frame no such event comes.
    if (!node.complete) for (const type of ['load', 'error']) node.addEventListener(type, loaded, { once: true })
    shown.set(node, attributes.src)
  }
  /** The recorder tells the address of a link whole. */
  const linked = (node, attributes) => {
    if (!node || !attributes || !('href' in attributes) || (node.localName !== 'a' && node.localName !== 'area')) return
    attributes[${JSON.stringify(ADDRESS)}] = attributes.href
    attributes.href = node.getAttribute('href')
  }
  ${STYLES}
  ${ROOMS}
  ${FILLS}
  ${STATES}
  /** The text of each style file asked for; \`null\` — there is none. */
  const files = new Map()
  /** The styles of the batches that wait, with their sources. */
  let lacking = []
  let late
  const mend = ({ attributes, sources }) => {
    const known = sources.map((each) => (each.url ? { text: files.get(each.url), base: each.url } : each)).filter(({ text }) => text)
    try { attributes._cssText = mended(attributes._cssText, known) } catch (error) { console.debug('even keel: the mirror', error) }
  }
  const styled = (node, attributes) => {
    if (!node || !node.sheet || !attributes || !isLossy(attributes._cssText || '')) return
    const sources = sourcesOf(node.sheet, node.localName === 'style' && { text: node.textContent, base: node.baseURI })
    const unknown = sources.map(({ url }) => url).filter((url) => url && !files.has(url))
    if (unknown.length === 0) return mend({ attributes, sources })
    lacking.push({ attributes, sources })
    const fresh = [...new Set(unknown)].filter((url) => !asked.has(url))
    if (fresh.length === 0) return
    for (const url of fresh) asked.add(url)
    clearTimeout(late)
    late = setTimeout(release, ${FILE_MS})
    tell(false, [], { files: fresh })
  }
  const inlined = (node, attributes) => {
    if (!attributes || !('style' in attributes)) return
    const filled = computedOwn(node)
    if (filled !== undefined) attributes.style = filled
  }
  const release = () => {
    clearTimeout(late)
    asked.clear()
    lacking.splice(0).forEach(mend)
    held.splice(0).forEach(post)
  }
  /**
   * A document told whole anew waits here for those of its loaded frames: the recorder tells each in a turn of its own,
   * and a mirror drawn without them would show empty frames for as long as the next batch is on its way.
   */
  let opening = null
  /** The frames the walk met whose documents are still to come. */
  const framed = new Set()
  /** The document told whole last. */
  let wholed = ''
  const opened = () => {
    if (!opening) return
    const { list, timer } = opening
    opening = null
    clearTimeout(timer)
    styles(drawn)
    drawn.clear()
    tellRooms(events)
    noteStates(events)
    tell(true, list.concat(events.splice(0)))
  }
  const dropOpening = () => {
    if (opening) clearTimeout(opening.timer)
    opening = null
  }
  /** The documents and the shadow roots: no selector reaches into them. */
  const roots = new Set()
  /** Those the batch in hand draws in. */
  const drawn = new Set()
  const know = (root) => {
    if (root.nodeType !== 9 && !root.host) return
    roots.add(root)
    drawn.add(root)
    listen(root)
  }
  /** The style sheets each of them had when the mirror was told of them last. */
  let worn = new WeakMap()
  /** The component's class in the window of its document; the recorder asks the top window alone. */
  const definedAs = (node, name) => node && node.namespaceURI === 'http://www.w3.org/1999/xhtml' && node.ownerDocument.defaultView?.customElements.get(name)
  /** The components defined after the mirror was told of their elements. */
  const defined = (name) => {
    const ids = [...roots].flatMap((root) => [...root.querySelectorAll('*')]).filter((each) => each.localName === name && definedAs(each, name)).map((each) => mirror.getId(each)).filter((id) => id > 0)
    if (ids.length > 0) own(${JSON.stringify(DEFINED)}, { ids })
  }
  /** The open popovers the walk met: the mirror is told of them after the nodes. */
  let popped = []
  const tellPopped = () => popped.splice(0).forEach((target) => popover({ target }))
  const walk = (node) => {
    if (node.tagName && definedAs(mirror.getNode(node.id), node.tagName)) node.isCustom = true
    if (node.isShadowHost) {
      const { shadowRoot } = mirror.getNode(node.id)
      if (shadowRoot) {
        // The mirror draws a moved element anew, with an empty root.
        worn.delete(shadowRoot)
        know(shadowRoot)
      }
    }
    // A root made in an element that stood here already is told of by what is in it alone.
    if (node.isShadow || node.type === 0) know(mirror.getNode(node.id).getRootNode())
    if (node.attributes) {
      // The mirror draws it anew, and is told anew what holds it.
      filled.delete(mirror.getNode(node.id))
      holding.delete(mirror.getNode(node.id))
      picture(mirror.getNode(node.id), node.attributes, true)
      styled(mirror.getNode(node.id), node.attributes)
      inlined(mirror.getNode(node.id), node.attributes)
      linked(mirror.getNode(node.id), node.attributes)
      measured(mirror.getNode(node.id))
      // Open before its root was listened to: in a snapshot, a frame that has loaded, a root that has appeared.
      if ('popover' in node.attributes && mirror.getNode(node.id).matches(':popover-open')) popped.push(mirror.getNode(node.id))
    }
    if (node.tagName === 'iframe' && mirror.getNode(node.id).contentDocument?.readyState === 'complete') framed.add(node.id)
    if (node.childNodes) for (const each of node.childNodes) walk(each)
  }
  const setterOf = (object) => (Object.getOwnPropertyDescriptor(object, 'adoptedStyleSheets') || {}).set
  /** The recorder hears only of a list put in place of the old one, not of a sheet added to it, as Stencil does, nor of an empty list. */
  const styles = (some) => {
    for (const root of some) {
      const list = root.adoptedStyleSheets
      const known = worn.get(root) || []
      let same = list.length === known.length
      for (let at = 0; same && at < known.length; at++) same = list[at] === known[at]
      if (same) continue
      const view = (root.ownerDocument || root).defaultView
      if (!view || !root.isConnected) continue
      const sheets = [...list]
      const heard = setterOf(root)
      // The recorder does not follow this root yet: it reads the list itself when it begins to.
      if (!heard || heard === setterOf((root.host ? view.ShadowRoot : view.Document).prototype)) continue
      worn.set(root, sheets)
      if (sheets.length > 0) root.adoptedStyleSheets = sheets
      else add({ type: 3, data: { source: 15, id: mirror.getId(root.host || root), styleIds: [] }, timestamp: Date.now() })
    }
  }
  /**
   * A frame recorded while its document was empty stays deaf to what is added to it: the recorder takes \`<html>\` under
   * the document for dropped, and forgets that only after a change it can tell. One is made for it (BTN-2559).
   */
  const wake = (node) => {
    const root = node && node.documentElement
    if (!root) return
    root.setAttribute('data-even-keel', '')
    root.removeAttribute('data-even-keel')
  }
  const add = (event) => {
    if (event.type === 4) {
      flush()
      whole = [event]
      return
    }
    if (event.type === 2) {
      roots.clear()
      worn = new WeakMap()
      sizes.disconnect()
      rooms.clear()
      fresh.clear()
      filled.clear()
      holding.clear()
      framed.clear()
      walk(event.data.node)
      const snapshot = [...(whole || []), event]
      whole = null
      tellRooms(snapshot)
      noteStates(snapshot)
      // Only a new document: who joins a known one is the only one drawn, the others skip its batch and what is in it.
      if (framed.size > 0 && doc !== wholed) opening = { list: snapshot.concat(events.splice(0)), timer: setTimeout(opened, ${FRAMES_MS}) }
      else tell(true, snapshot.concat(events.splice(0)))
      wholed = doc
      tellPopped()
      filling = ''
      fullscreen()
      tellFilled()
      tellStates()
      // The mirror has forgotten both with the old document, and a field that has the focus already tells of none.
      stood = ''
      focused = 0
      focus()
      return
    }
    // Told before the definition is made: look for its elements after it.
    if (event.type === 3 && event.data.source === 16) return void Promise.resolve().then(() => defined(event.data.define.name))
    if (event.type === 3 && event.data.source === 0) {
      if (event.data.isAttachIframe) for (const { parentId } of event.data.adds) framed.delete(parentId)
      for (const { node } of event.data.adds) walk(node)
      // Told before the recorder follows the document: wake it after that.
      if (event.data.isAttachIframe) for (const { node } of event.data.adds) setTimeout(() => wake(mirror.getNode(node.id)))
      for (const { id, attributes } of event.data.attributes) {
        picture(mirror.getNode(id), attributes)
        styled(mirror.getNode(id), attributes)
        inlined(mirror.getNode(id), attributes)
        linked(mirror.getNode(id), attributes)
      }
    }
    if (event.type === 3 && event.data.source === 15) {
      const node = mirror.getNode(event.data.id)
      const root = node && (node.shadowRoot || node)
      if (root && root.adoptedStyleSheets) worn.set(root, [...root.adoptedStyleSheets])
      // The mirror gets these sheets only now: which are disabled is to be told after them.
      if (holding.has(node)) holding.set(node, '')
    }
    if (event.type === 3 && CHANGES_STYLE.has(event.data.source)) stale = true
    // The recorder tells a text a script gave a field a timer turn later, and the frame that tells the scroll may come
    // first: the mirror would take that scroll for the echo of the person's own, and drop it (BTN-2646).
    if (event.type === 3 && event.data.source === 3 && /^(input|textarea)$/.test(mirror.getNode(event.data.id)?.localName)) return void setTimeout(queue, ${FIELD_SCROLL_MS}, event)
    queue(event)
  }
  const queue = (event) => {
    events.push(event)
    if (!waits) {
      waits = true
      Promise.resolve().then(flush)
    }
    tellPopped()
    // The element with the focus may have been one the recorder did not know yet.
    if (focused === -1 && event.type === 3) focus()
    if (opening && framed.size === 0) opened()
  }
  const own = (tag, payload) => add({ type: 5, data: { tag, payload }, timestamp: Date.now() })

  const deep = () => {
    let at = document.activeElement
    for (;;) {
      if (at && at.shadowRoot && at.shadowRoot.activeElement) at = at.shadowRoot.activeElement
      else if (at && at.localName === 'iframe' && at.contentDocument && at.contentDocument.activeElement) at = at.contentDocument.activeElement
      else return at
    }
  }
  let stood = ''
  const caret = () => {
    const at = deep()
    if (!at || !/^(input|textarea)$/.test(at.localName)) return
    let start = null
    try { start = at.selectionStart } catch {}
    const id = mirror.getId(at)
    if (start === null || !(id > 0)) return
    const now = id + ' ' + start + ' ' + at.selectionEnd + ' ' + at.value.length
    if (now === stood) return
    stood = now
    own(${JSON.stringify(CARET)}, { id, start, end: at.selectionEnd })
  }
  let focused = 0
  const focus = () => {
    const at = deep()
    const id = at && at !== document.body ? mirror.getId(at) : 0
    if (id === focused) return
    focused = id
    stood = ''
    own(${JSON.stringify(FOCUS)}, { id: id > 0 ? id : 0 })
    caret()
  }
  const left = () => setTimeout(focus)
  const gone = new AbortController()
  /** The last scroll of anything in the page, the person's or its own. */
  let rolledAt = -Infinity
  const rolled = () => { rolledAt = performance.now() }
  /** Nothing of a frame reaches the window, nor does a step between two fields of one shadow root. */
  const listen = (root) => {
    if (!root || root === document) return
    const { signal } = gone
    root.addEventListener('scroll', rolled, { capture: true, passive: true, signal })
    root.addEventListener('focusin', focus, { capture: true, signal })
    root.addEventListener('focusout', left, { capture: true, signal })
    root.addEventListener('input', caret, { capture: true, signal })
    root.addEventListener('toggle', popover, { capture: true, signal })
    // A frame that stays on the full screen says nothing of a change inside it to the document around.
    root.addEventListener('fullscreenchange', fullscreen, { capture: true, signal })
    if (root.nodeType === 9) root.addEventListener('selectionchange', caret, { capture: true, signal })
  }
  const popover = ({ target }) => {
    if (!target || !target.popover) return
    const id = mirror.getId(target)
    if (id > 0) own(${JSON.stringify(POPOVER)}, { id, open: target.matches(':popover-open') })
  }
  let filling = ''
  /** A frame on the full screen and what it holds there; a shadow host the document names in an element's stead is none. */
  const fullscreen = () => {
    const ids = []
    for (let at = document.fullscreenElement; at;) {
      let next = at.shadowRoot && at.shadowRoot.fullscreenElement
      if (!next) {
        const id = mirror.getId(at)
        if (id > 0) ids.push(id)
        next = at.localName === 'iframe' && at.contentDocument && at.contentDocument.fullscreenElement
      }
      at = next
    }
    if (ids.join() === filling) return
    filling = ids.join()
    own(${JSON.stringify(FULLSCREEN)}, { ids })
  }
  const typed = (event) => {
    const [at] = event.composedPath()
    if (isPassword(at)) secret.add(at)
    caret()
  }
  /** Or failed: the mirror fails to load it too, and shows its words as the page does. */
  const loaded = ({ type, target }) => {
    if (!target || target.localName !== 'img' || !target.currentSrc) return
    // The same address once more makes the mirror ask again; after a failure there is nothing to ask for.
    const again = early.delete(target) && type === 'load'
    if (!again && shown.get(target) === target.currentSrc) return
    const id = mirror.getId(target)
    if (!(id > 0)) return
    shown.set(target, target.currentSrc)
    const attributes = { src: target.currentSrc }
    sized(target, attributes)
    add({ type: 3, data: { source: 0, texts: [], removes: [], adds: [], attributes: [{ id, attributes }] }, timestamp: Date.now() })
  }

  const isForeign = (each) => {
    if (each.localName !== 'iframe') return true
    try { return !each.contentDocument } catch { return true }
  }
  /** Those in the document or the shadow root, seen through \`clip\` in the page's coordinates; \`x\`, \`y\` — where its own begin. */
  const boxesIn = (root, x, y, clip, found) => {
    for (const each of root.querySelectorAll('canvas, video, iframe, embed, object')) {
      const id = mirror.getId(each)
      if (!(id > 0)) continue
      const box = each.getBoundingClientRect()
      if (box.width < 2 || box.height < 2) continue
      let [left, top, right, bottom] = [Math.max(box.left + x, clip[0]), Math.max(box.top + y, clip[1]), Math.min(box.right + x, clip[2]), Math.min(box.bottom + y, clip[3])]
      if (right - left < 1 || bottom - top < 1 || !each.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue
      const { body, documentElement, defaultView } = each.ownerDocument
      // Nothing around an element on the full screen clips it.
      for (let at = each.matches(':fullscreen') ? null : up(each); at && at !== body && at !== documentElement; at = at.matches(':fullscreen') ? null : up(at)) {
        if (defaultView.getComputedStyle(at).overflow === 'visible') continue
        const around = at.getBoundingClientRect()
        ;[left, top, right, bottom] = [Math.max(left, around.left + x), Math.max(top, around.top + y), Math.min(right, around.right + x), Math.min(bottom, around.bottom + y)]
      }
      if (right - left < 1 || bottom - top < 1) continue
      if (isForeign(each)) found.push({ id, box: { x: left, y: top, width: right - left, height: bottom - top }, dx: left - x - box.left, dy: top - y - box.top })
      else {
        const [inX, inY] = [x + box.left + each.clientLeft, y + box.top + each.clientTop]
        boxesIn(each.contentDocument, inX, inY, [Math.max(left, inX), Math.max(top, inY), Math.min(right, inX + each.clientWidth), Math.min(bottom, inY + each.clientHeight)], found)
      }
    }
  }
  const up = (node) => node.parentElement || node.getRootNode().host || null
  const boxes = () => {
    const found = []
    const whole = [0, 0, innerWidth, innerHeight]
    boxesIn(document, 0, 0, whole, found)
    for (const root of roots) if (root.host && root.isConnected && root.ownerDocument === document) boxesIn(root, 0, 0, whole, found)
    return found
  }
  const look = () => {
    const now = boxes().length > 0
    if (now === pictures) return
    pictures = now
    tell(false, [])
  }

  const inside = (node, fx, fy) => {
    const box = node.getBoundingClientRect()
    if (box.width === 0 && box.height === 0) return null
    let [x, y] = [box.x + box.width * fx, box.y + box.height * fy]
    for (let at = node.ownerDocument.defaultView; at && at !== window; at = at.parent) {
      const frame = at.frameElement
      if (!frame) return null
      const around = frame.getBoundingClientRect()
      x += around.x + frame.clientLeft
      y += around.y + frame.clientTop
    }
    return { x, y }
  }
  const seen = (at) => at && at.x >= 0 && at.y >= 0 && at.x < innerWidth && at.y < innerHeight
  let stop
  const timer = setInterval(() => {
    look()
    for (const root of roots) if (!root.isConnected || !(root.ownerDocument || root).defaultView) roots.delete(root)
    styles(roots)
    tellFilled()
    tellStates()
    if (gutters && stale) search()
  }, 500)
  // One made in an element that stands here already, and still empty, is told of by nothing.
  const { attachShadow } = Element.prototype
  const attaching = function (options) {
    const root = attachShadow.call(this, options)
    if (this.shadowRoot && this.isConnected) know(root)
    return root
  }
  Element.prototype.attachShadow = attaching
  addEventListener('scroll', look, { capture: true, passive: true })
  addEventListener('scroll', rolled, { capture: true, passive: true, signal: gone.signal })
  document.addEventListener('selectionchange', caret, true)
  addEventListener('input', typed, true)
  addEventListener('focusin', focus, true)
  addEventListener('focusout', left, true)
  // Not on the window, which hears of no loaded picture.
  document.addEventListener('load', loaded, true)
  addEventListener('toggle', popover, true)
  addEventListener('fullscreenchange', fullscreen, { capture: true, signal: gone.signal })
  // The mirror answers the page's queries for the theme by the one a batch names: another theme needs the page whole.
  const scheme = matchMedia('(prefers-color-scheme: dark)')
  scheme.addEventListener('change', () => document.readyState !== 'loading' && window[KEY].full(true), { signal: gone.signal })
  const start = () => {
    stop = record({
      emit: add,
      recordAfter: 'DOMContentLoaded',
      collectFonts: true,
      inlineImages: false,
      recordCanvas: false,
      // Every field is asked about: one drawn as dots is of type text to the recorder.
      maskInputOptions: { password: true, input: true, textarea: true },
      maskInputFn: (text, element) => {
        if (!isPassword(element)) return text
        secret.add(element)
        return '*'.repeat(text.length)
      },
      sampling: { mousemove: false, mouseInteraction: false, scroll: 50, media: 1000 },
      errorHandler: (error) => { console.debug('even keel: the mirror', error); return true },
    })
    look()
  }
  ${LOOK_SCRIPT}
  window[KEY] = {
    boxes,
    look: lookAt,
    doc: () => doc,
    /** For \`scripts/mirror-check.ts\`: the frame's own handle of this name gives the same ids. */
    idOf: (node) => mirror.getId(node),
    nodeOf: (id) => mirror.getNode(id),
    document: () => document,
    /** Where the place of the element is now, scrolled into view when the page moved it out; \`null\` — it is gone. */
    at: (id, fx, fy) => {
      const node = mirror.getNode(id)
      if (!node || node.nodeType !== 1 || !node.isConnected) return null
      const at = inside(node, fx, fy)
      if (seen(at) || at === null || node.getBoundingClientRect().height > innerHeight) return at
      node.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
      return inside(node, fx, fy)
    },
    scroll: (id, left, top) => {
      const node = mirror.getNode(id)
      const to = !node ? null : node.nodeType === 9 ? node.defaultView : node
      if (to) to.scrollTo({ left, top, behavior: 'instant' })
    },
    caret: (id, start, end) => {
      const node = mirror.getNode(id)
      if (!node || !node.setSelectionRange) return
      if (deep() !== node) node.focus({ preventScroll: true })
      try { node.setSelectionRange(start, end) } catch {}
    },
    full: (anew) => {
      if (!anew) opened()
      if (anew) {
        dropOpening()
        doc = newDoc()
        events = []
        held = []
        lacking = []
      }
      try { record.takeFullSnapshot() } catch (error) { failed(error) }
    },
    /** Waits for the pictures of this address that are still loading; \`true\` — one still is after \`ms\`. */
    pending: async (url, ms) => {
      const loading = [document, ...roots].flatMap((root) => [...root.querySelectorAll('img')]).filter((each) => !each.complete && (each.currentSrc || each.src) === url)
      if (loading.length === 0) return false
      await Promise.race([new Promise((done) => setTimeout(done, ms)), ...loading.map((each) => new Promise((done) => ['load', 'error'].forEach((type) => each.addEventListener(type, done, { once: true }))))])
      return loading.every((each) => !each.complete)
    },
    file: (url, text) => {
      files.set(url, text)
      if (asked.delete(url) && asked.size === 0) release()
    },
    stop: () => {
      clearInterval(timer)
      clearTimeout(late)
      dropOpening()
      removeEventListener('scroll', look, true)
      document.removeEventListener('selectionchange', caret, true)
      removeEventListener('input', typed, true)
      removeEventListener('focusin', focus, true)
      removeEventListener('focusout', left, true)
      gone.abort()
      sizes.disconnect()
      document.removeEventListener('load', loaded, true)
      removeEventListener('toggle', popover, true)
      if (stop) stop()
      if (Element.prototype.attachShadow === attaching) Element.prototype.attachShadow = attachShadow
      delete window[KEY]
    },
  }
  try { start() } catch (error) { failed(error) }
})()`

const call = (what: string): string => `${HANDLE}?.${what}`

export const LOOK = call('look()')
export const DOC = call('doc()')
export const BOXES = call('boxes()')
export const STOP = call('stop()')
export const full = (anew: boolean): string => call(`full(${anew})`)
export const pending = (url: string, ms: number): string => call(`pending(${JSON.stringify(url)}, ${ms})`)
/** The text of a style file the page asked for; `null` — there is none. */
export const fileOf = (url: string, text: string | null): string => call(`file(${JSON.stringify(url)}, ${JSON.stringify(text)})`)
export const placeOf = ({ id, fx, fy }: { id: number; fx: number; fy: number }): string => call(`at(${id}, ${fx}, ${fy})`)
export const caretAt = (id: number, start: number, end: number): string => call(`caret(${id}, ${start}, ${end})`)
export const scrollTo = (id: number, x: number, y: number): string => call(`scroll(${id}, ${x}, ${y})`)

/** The page's own copy of a thing it has loaded and the browser no longer holds. */
export const fetched = (url: string): string => `fetch(${JSON.stringify(url)}, { cache: 'force-cache', credentials: 'same-origin' }).then(async (response) => {
  if (!response.ok) return null
  const bytes = new Uint8Array(await response.arrayBuffer())
  let text = ''
  for (let at = 0; at < bytes.length; at += 32768) text += String.fromCharCode(...bytes.subarray(at, at + 32768))
  return { type: (response.headers.get('content-type') || '').split(';')[0].trim(), data: btoa(text) }
}, () => null)`
