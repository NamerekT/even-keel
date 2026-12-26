import type { Filled } from '../../../src/browser/mirror-shape.js'
import { isElement } from './dom.js'

/** Holds the elements where the page's finished animations left them: by animations over from the start, as `Rooms` does. */
export class Fills {
  private readonly given = new WeakMap<Element, Map<string, Animation>>()

  constructor(private readonly nodeOf: (id: number) => Node | null) {}

  set({ id, pseudo, values }: Filled): void {
    const node = this.nodeOf(id)
    if (!isElement(node)) return
    const given = this.given.get(node) ?? new Map<string, Animation>()
    this.given.set(node, given)
    given.get(pseudo)?.cancel()
    given.delete(pseudo)
    if (Object.keys(values).length > 0) given.set(pseudo, node.animate([values], { duration: 0, fill: 'forwards', pseudoElement: pseudo || null }))
  }
}
