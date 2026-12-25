import type { Element, Nodes, Root } from 'hast'

const BLOCKS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'blockquote', 'tr'])

/** The text of a node: of a block of code it is the source's lines, one for one. */
const textOf = (node: Nodes): string => (node.type === 'text' ? node.value : 'children' in node ? node.children.map((child) => textOf(child as Nodes)).join('') : '')

/**
 * Tells each block of rendered markdown its lines in the source, `data-lines="12-14"` (BTN-2385). A block of code has
 * `data-exact` too: its text goes line for line from the first of them, the fence left out.
 */
export function rehypeSourceLines() {
  const mark = (element: Element, inPre: boolean) => {
    const { position, tagName, properties } = element
    if (position === undefined) return
    const { start, end } = position
    if (inPre && tagName === 'code') {
      const lines = textOf(element).replace(/\n$/, '').split('\n').length
      // An indented block has no fence.
      const first = end.line - start.line + 1 > lines ? start.line + 1 : start.line
      Object.assign(properties, { dataLines: `${first}-${first + lines - 1}`, dataExact: '' })
    } else if (BLOCKS.has(tagName)) properties.dataLines = `${start.line}-${end.line}`
  }
  const visit = (node: Root | Element, inPre: boolean) => {
    for (const child of node.children) {
      if (child.type !== 'element') continue
      mark(child, inPre)
      visit(child, child.tagName === 'pre')
    }
  }
  return (tree: Root) => visit(tree, false)
}
