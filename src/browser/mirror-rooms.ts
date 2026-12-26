import { ROOM } from './mirror-shape.js'

/**
 * What runs in a mirrored page to tell the room its elements keep for scroll bars, as text like the rest of `mirror-page.ts`,
 * which holds it (BTN-2494, `docs/browser/mirror.md`). The page's browser draws no bars and still keeps the room of
 * `scrollbar-gutter`, and widens a text field without a width of its own by one; the person's browser may do neither.
 */
export const ROOMS = String.raw`
  /** The recorder's sources that may give an element another style: of the markup, a rule, a declaration, an adopted sheet. */
  const CHANGES_STYLE = new Set([0, 8, 13, 15])
  /** The elements that keep a room or may, with what the mirror was told of each. */
  const rooms = new Map()
  const NONE = JSON.stringify({ left: 0, right: 0 })
  const sizes = new ResizeObserver((list) => { for (const { target } of list) room(target) })
  const styleOf = (node) => node.ownerDocument.defaultView && node.ownerDocument.defaultView.getComputedStyle(node)
  const px = (style, ...names) => names.reduce((sum, name) => sum + (parseFloat(style[name]) || 0), 0)
  /** Those whose room goes with the batch in hand. */
  const fresh = new Set()
  const follow = (node) => {
    rooms.set(node, NONE)
    // One followed already would be told of only at its next size.
    sizes.unobserve(node)
    sizes.observe(node)
    fresh.add(node)
  }
  const isGuttered = (node) => {
    const style = styleOf(node)
    return !!style && style.scrollbarGutter !== 'auto'
  }
  /** Told of anew: the mirror may have drawn it anew. */
  const measured = (node) => {
    if (rooms.has(node) || /^(html|textarea)$/.test(node.localName) || (gutters && isGuttered(node))) follow(node)
  }
  const search = () => {
    stale = false
    for (const root of roots) {
      for (const each of root.querySelectorAll('*')) if (!rooms.has(each) && isGuttered(each)) follow(each)
    }
  }
  /**
   * Before a batch is closed, so that the mirror never draws an element of it without its room: the size observer and the
   * timer would tell of it in a later one.
   */
  const tellRooms = (batch) => {
    if (!gutters && stringify(batch).includes('scrollbar-gutter')) {
      gutters = true
      search()
    }
    for (const each of fresh) room(each)
    fresh.clear()
  }
  /** The width the root is laid out in: with the bars hidden its \`clientWidth\` tells the whole window. */
  const viewOf = (root, style, isFree) =>
    isFree && style.maxWidth === 'none' ? root.offsetWidth + px(style, 'marginLeft', 'marginRight') : Math.min(root.scrollWidth, root.ownerDocument.defaultView.innerWidth)
  const roomOf = (node, style) => {
    const isFree = /^(auto|.*-content)$/.test(node.computedStyleMap().get('width').toString())
    const root = node === node.ownerDocument.documentElement
    const found = { left: 0, right: 0 }
    if (style.scrollbarGutter !== 'auto' && node.clientWidth > 0) {
      const all = root
        ? node.ownerDocument.defaultView.innerWidth - viewOf(node, style, isFree)
        : Math.round(node.offsetWidth - node.clientWidth - px(style, 'borderLeftWidth', 'borderRightWidth'))
      found.left = /both/.test(style.scrollbarGutter) ? all / 2 : root ? 0 : Math.round(node.clientLeft - px(style, 'borderLeftWidth'))
      found.right = all - found.left
    }
    const isWidened = node.localName === 'textarea' && isFree
    // The mirror makes the room out of padding, which would come on top of such a width.
    const isGrown = !root && !isFree && style.boxSizing === 'content-box' && found.left + found.right > 0
    if ((isWidened || isGrown) && node.offsetWidth > 0) {
      const { width } = node.getBoundingClientRect()
      // Another width than the layout's comes of a transform.
      found.width = Math.abs(width - node.offsetWidth) < 1 ? width : node.offsetWidth
    }
    return found
  }
  const room = (node) => {
    const id = mirror.getId(node)
    const style = node.isConnected && id > 0 && styleOf(node)
    if (!style) {
      sizes.unobserve(node)
      rooms.delete(node)
      return
    }
    const found = roomOf(node, style)
    const now = JSON.stringify(found)
    if (now === rooms.get(node)) return
    rooms.set(node, now)
    own(${JSON.stringify(ROOM)}, { id, ...found })
  }
`
