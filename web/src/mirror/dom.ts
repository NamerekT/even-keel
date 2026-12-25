/** The mirrored page's elements as the mirror looks at them: by what they are, for the frame has several documents. */

const NO_TEXT = new Set(['button', 'checkbox', 'color', 'date', 'datetime-local', 'file', 'hidden', 'image', 'month', 'radio', 'range', 'reset', 'submit', 'time', 'week'])

export type TextField = HTMLInputElement | HTMLTextAreaElement

export const isElement = (node: unknown): node is Element => (node as Node | null)?.nodeType === 1
export const isDocument = (node: unknown): node is Document => (node as Node | null)?.nodeType === 9
export const isTextField = (node: unknown): node is TextField => isElement(node) && (node.localName === 'textarea' || (node.localName === 'input' && !NO_TEXT.has((node as HTMLInputElement).type)))
export const isDialog = (node: unknown): node is HTMLDialogElement => isElement(node) && node.localName === 'dialog'
export const isEditable = (node: unknown): node is HTMLElement => isElement(node) && (node as HTMLElement).isContentEditable === true
export const isForeign = (node: Element): boolean => (node.localName === 'iframe' && (node as HTMLIFrameElement).dataset.foreign !== undefined) || node.localName === 'embed' || node.localName === 'object'

/** The element of the event, inside a shadow root too. */
export const elementOf = (event: Event): Element | null => {
  const [first] = event.composedPath()
  return isElement(first) ? first : isDocument(first) ? first.documentElement : null
}

/** The parent, out of a shadow root too. */
export const parentOf = (node: Element): Element | null => node.parentElement ?? ((node.getRootNode() as ShadowRoot).host as Element | undefined) ?? null

/** Where a point of the element's document is in the outermost page. */
export function outermost(node: Node, x: number, y: number, top: Window): { x: number; y: number } {
  let at = (isDocument(node) ? node : node.ownerDocument!).defaultView
  while (at !== null && at !== top) {
    const frame = at.frameElement
    if (frame === null) break
    const box = frame.getBoundingClientRect()
    x += box.x + frame.clientLeft
    y += box.y + frame.clientTop
    at = at.parent as Window & typeof globalThis
  }
  return { x, y }
}

/** The element with the keyboard, inside the page's frames and shadow roots too. */
export function focusedIn(document: Document): Element | null {
  let at = document.activeElement
  for (;;) {
    const inner: Element | null | undefined = at?.shadowRoot?.activeElement ?? (at?.localName === 'iframe' ? (at as HTMLIFrameElement).contentDocument?.activeElement : undefined)
    if (inner == null) return at
    at = inner
  }
}

/** Whether the wheel turns something here by itself. */
export function scrolls(node: Element | null, dx: number, dy: number): boolean {
  for (let at = node; at !== null; at = parentOf(at) ?? (at.ownerDocument.defaultView?.frameElement as Element | null)) {
    const { ownerDocument: document } = at
    const root = at === document.scrollingElement
    const style = document.defaultView!.getComputedStyle(at)
    const can = (overflow: string) => (root ? !/hidden|clip/.test(overflow) : /auto|scroll|overlay/.test(overflow))
    if (dy !== 0 && can(style.overflowY) && at.scrollHeight > at.clientHeight + 1 && (dy < 0 ? at.scrollTop > 0 : at.scrollTop + at.clientHeight < at.scrollHeight - 1)) return true
    if (dx !== 0 && can(style.overflowX) && at.scrollWidth > at.clientWidth + 1 && (dx < 0 ? at.scrollLeft > 0 : at.scrollLeft + at.clientWidth < at.scrollWidth - 1)) return true
  }
  return false
}

/** The page handles the fingers here itself, wholly or across: they are all its own. */
export function takesTouch(node: Element | null): boolean {
  if (node === null) return false
  if (isForeign(node) || (node.localName === 'input' && (node as HTMLInputElement).type === 'range')) return true
  for (let at: Element | null = node; at !== null; at = parentOf(at)) {
    const action = at.ownerDocument.defaultView!.getComputedStyle(at).touchAction
    if (action !== '' && action !== 'auto' && action !== 'manipulation') return true
  }
  return false
}
