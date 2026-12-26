import { FILLS_SCREEN } from '../../../src/browser/mirror-shape.js'
import { isElement, parentOf } from './dom.js'

const AT = `[${FILLS_SCREEN}]`
/**
 * The browser's own rules of `:fullscreen`, and the taking back of those of a popover, which the element is here:
 * `:where` leaves the page's own borders and colours stronger.
 */
const RULES = [
  `${AT} { position: fixed !important; inset: 0 !important; margin: 0 !important; box-sizing: border-box !important; min-width: 0 !important; max-width: none !important; min-height: 0 !important; max-height: none !important; width: 100% !important; height: 100% !important; transform: none !important; object-fit: contain; }`,
  `:where(${AT}) { border: none; padding: 0; overflow: visible; color: inherit; background-color: transparent; }`,
  `${AT}::backdrop { background: black; }`,
].join('\n')

/** A made sheet serves one document only. */
const sheets = new WeakMap<Document, CSSStyleSheet>()

function wear(root: Document | ShadowRoot): void {
  const document = root.ownerDocument ?? (root as Document)
  let sheet = sheets.get(document)
  if (sheet === undefined) {
    sheet = new (document.defaultView as Window & typeof globalThis).CSSStyleSheet()
    sheet.replaceSync(RULES)
    sheets.set(document, sheet)
  }
  if (!root.adoptedStyleSheets.includes(sheet)) root.adoptedStyleSheets.push(sheet)
}

/**
 * What the page holds on the full screen fills the view of the mirror, not the person's screen: it is put into the
 * browser's top layer as a popover, which needs no gesture and leaves the element where it stands in the markup.
 */
export class Screen {
  private wanted: number[] = []
  /** The elements opened here, and whether the popover in them is our own. */
  private readonly filled = new Map<HTMLElement, boolean>()

  constructor(private readonly nodeOf: (id: number) => Node | null) {}

  clear(): void {
    this.wanted = []
  }

  /** The elements the page holds on the full screen now, the outer first. */
  set(ids: number[]): void {
    this.wanted = ids
  }

  /** After each batch: an element may have been drawn anew. `true` — something has come into the top layer. */
  fit(): boolean {
    const now = this.wanted.map((id) => this.nodeOf(id)).filter((node): node is HTMLElement => isElement(node) && node.isConnected && 'showPopover' in node)
    for (const [element, own] of this.filled) {
      if (now.includes(element)) continue
      this.filled.delete(element)
      element.removeAttribute(FILLS_SCREEN)
      if (own) element.removeAttribute('popover')
    }
    let came = false
    for (const element of now) {
      const known = this.filled.has(element)
      if (!known) this.filled.set(element, !element.hasAttribute('popover'))
      element.setAttribute(FILLS_SCREEN, '')
      wear(element.getRootNode() as Document | ShadowRoot)
      if (this.filled.get(element)) element.setAttribute('popover', 'manual')
      // One open already stands under what was opened after it: opened again, it comes over.
      if (known && element.matches(':popover-open')) continue
      try {
        if (element.matches(':popover-open')) element.hidePopover()
        element.showPopover()
        came = true
      } catch {
        // A modal dialog is in the top layer already.
      }
    }
    return came
  }

  /** Whether the element is one of those, or inside one. */
  holds(node: Element): boolean {
    for (let at: Element | null = node; at !== null; at = parentOf(at) ?? at.ownerDocument.defaultView?.frameElement ?? null) {
      if (at.hasAttribute(FILLS_SCREEN)) return true
    }
    return false
  }
}
