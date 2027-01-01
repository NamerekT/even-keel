/**
 * What the mirror shows, looked at as the machine looks at the page (`src/browser/mirror-look-page.ts`), for the check
 * after a press (BTN-2483).
 */
import { GRID, steady, type LayerItem, type Look } from '../../../src/browser/mirror-look.js'
import { FILLS_SCREEN } from '../../../src/browser/mirror-shape.js'
import { isElement, parentOf } from './dom.js'
import type { Drawn } from './drawn.js'

/** The frame is the person's: it is not held longer than this at a time, ms. */
const SLICE_MS = 8
/** As long as the machine waits between its two looks. */
const APART_MS = 700
/** So far above and below a row of the grid: nothing this high or higher is then between all the rows looked at. */
const NEAR = Math.floor(GRID / 3)

const inner = (node: Element): Document | null => (node.localName === 'iframe' ? (node as HTMLIFrameElement).contentDocument : null)
const upOf = (node: Element): Element | null => parentOf(node) ?? node.ownerDocument.defaultView?.frameElement ?? null

function hit(document: Document, x: number, y: number): Element | null {
  let at = document.elementFromPoint(x, y)
  while (at !== null) {
    let next: Element | null = null
    if (at.shadowRoot !== null) {
      next = at.shadowRoot.elementFromPoint(x, y)
      if (next === at || (next !== null && next.getRootNode() !== at.shadowRoot)) next = null
    }
    const page = next === null ? inner(at) : null
    if (page !== null) {
      const box = at.getBoundingClientRect()
      x -= box.x + at.clientLeft
      y -= box.y + at.clientTop
      next = page.elementFromPoint(x, y)
    }
    if (next === null) return at
    at = next
  }
  return null
}

/** `finely` — what is between the grid's rows too. */
async function once(drawn: Drawn, doc: string, finely = false): Promise<Look> {
  const { document } = drawn
  const { innerWidth: width, innerHeight: height } = drawn.window
  const idOf = (node: Element) => drawn.mirror.getId(node)
  /** The nearest around it the recorder knows; the page's background is one, whether it is the body or the root. */
  const known = (node: Element | null): number => {
    while (node !== null && !(idOf(node) > 0)) node = upOf(node)
    if (node?.localName === 'body') node = node.ownerDocument.documentElement
    return node === null ? 0 : Math.max(0, idOf(node))
  }
  const layer: LayerItem[] = []
  const open = (root: Document | ShadowRoot) => {
    for (const node of root.querySelectorAll('*')) {
      // Shown here as a popover, told of as what the page has.
      const kind = node.hasAttribute(FILLS_SCREEN) ? 'fullscreen' : node.matches(':popover-open') ? 'popover' : node.matches(':modal') ? (node.localName === 'dialog' ? 'dialog' : 'fullscreen') : node.matches(':fullscreen') ? 'fullscreen' : undefined
      if (kind !== undefined && idOf(node) > 0) layer.push({ id: idOf(node), kind, what: node.localName })
      if (node.shadowRoot !== null) open(node.shadowRoot)
      const page = inner(node)
      if (page !== null) open(page)
    }
  }
  open(document)
  let began = performance.now()
  const onTop = async (rows: number[]): Promise<number[]> => {
    const ids: number[] = []
    for (const y of rows) {
      for (let x = GRID / 2; x < width; x += GRID) {
        const at = hit(document, x, y)
        ids.push(isElement(at) ? known(at) : 0)
        if (performance.now() - began <= SLICE_MS) continue
        await new Promise((done) => setTimeout(done))
        began = performance.now()
      }
    }
    return ids
  }
  const rows: number[] = []
  for (let y = GRID / 2; y < height; y += GRID) rows.push(y)
  const grid = await onTop(rows)
  if (!finely) return { doc, width, height, grid, layer }
  const between = await onTop(rows.flatMap((y) => [y - NEAR, y + NEAR]))
  return { doc, width, height, grid, layer, between: [...new Set(between)] }
}

/** Two looks a moment apart, and only what they agree on; `undefined` — the page was written anew between them. */
export async function lookAt(drawn: Drawn, doc: () => string): Promise<Look | undefined> {
  const first = await once(drawn, doc())
  await new Promise((done) => setTimeout(done, APART_MS))
  return steady(first, await once(drawn, doc(), true))
}
