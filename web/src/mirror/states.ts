import type { ScriptState } from '../../../src/browser/mirror-shape.js'
import { isDocument, isElement } from './dom.js'

/** Sets on the mirrored elements what only the page's scripts set on its own. */
export class States {
  /** A component's internals are given out once. */
  private readonly internals = new WeakMap<Element, ElementInternals>()
  /** Those whose sheets or states were set here: only they have anything to take back. */
  private readonly touched = new WeakSet<Node>()

  constructor(private readonly nodeOf: (id: number) => Node | null) {}

  set({ id, off, adoptedOff, half, states, properties }: ScriptState): void {
    const node = this.nodeOf(id)
    if (isDocument(node)) {
      this.adopted(node, node, adoptedOff)
      const css = (node.defaultView as (Window & typeof globalThis) | null)?.CSS
      for (const each of properties ?? []) {
        try {
          css?.registerProperty(each)
        } catch {
          // Registered already: the document was told whole once more.
        }
      }
      return
    }
    if (!isElement(node)) return
    if (node.shadowRoot) this.adopted(node, node.shadowRoot, adoptedOff)
    const { sheet } = node as HTMLStyleElement
    if (sheet && (node.localName === 'style' || node.localName === 'link')) sheet.disabled = off === true
    if (node.localName === 'input') (node as HTMLInputElement).indeterminate = half === true
    if (node.localName.includes('-')) this.states(node as HTMLElement, states ?? [])
  }

  private adopted(node: Node, root: Document | ShadowRoot, off: number[] | undefined): void {
    if (off === undefined && !this.touched.has(node)) return
    this.touched.add(node)
    root.adoptedStyleSheets.forEach((sheet, at) => (sheet.disabled = off?.includes(at) === true))
  }

  private states(node: HTMLElement, names: string[]): void {
    let internals = this.internals.get(node)
    if (!internals) {
      if (names.length === 0) return
      try {
        internals = node.attachInternals()
      } catch {
        return
      }
      this.internals.set(node, internals)
    }
    internals.states.clear()
    for (const name of names) internals.states.add(name)
  }
}
