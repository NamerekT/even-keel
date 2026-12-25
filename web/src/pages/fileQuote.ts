import type { FileLook } from './feedFiles.js'
import { rangeAt, squeeze, textsOf } from './quotePlace.js'
import type { FilePlace } from './replyBlocks.js'

/** Text selected in a file beside the chat (BTN-2385): what is quoted, its lines, and finding it again after a reload. */

/** The characters of a quote at most: a file selected whole is named by its lines, its text is its start. */
export const QUOTE_CHARS = 20_000

export type FileSelection = { quote: string } & Pick<FilePlace, 'from' | 'to' | 'start' | 'cut'>

interface Point {
  node: Text
  offset: number
}

/** `box` — the element that scrolls; the numbers of the code's lines are no text of the file. */
const contentOf = (box: HTMLElement): HTMLElement => box.querySelector<HTMLElement>('.file-view__lines') ?? box

const newlines = (text: string): number => text.split('\n').length - 1

/** The first and the last letter of the selection within `nodes`: its ends may stand at a neighbour block or outside the text. */
function endsOf(range: Range, nodes: Text[]): { first: Point; last: Point } | null {
  let first: Point | null = null
  let last: Point | null = null
  for (const node of nodes) {
    if (!range.intersectsNode(node)) continue
    const from = node === range.startContainer ? range.startOffset : 0
    const text = node.data.slice(from, node === range.endContainer ? range.endOffset : undefined)
    const lead = text.search(/\S/)
    if (lead < 0) continue
    first ??= { node, offset: from + lead }
    last = { node, offset: from + text.trimEnd().length - 1 }
  }
  return first === null || last === null ? null : { first, last }
}

/** The text of `root` before the point. */
function before(root: Element, { node, offset }: Point): string {
  const range = document.createRange()
  range.selectNodeContents(root)
  range.setEnd(node, offset)
  return range.toString()
}

const linesOf = (block: HTMLElement): [number, number] => {
  const [from, to] = block.dataset.lines!.split('-').map(Number)
  return [from!, to!]
}

/** The lines of the block of rendered markdown the point is in: its own text alone, without the blocks inside it above and below. */
function blockLines({ node, offset }: Point): [number, number] | null {
  const block = node.parentElement?.closest<HTMLElement>('[data-lines]') ?? null
  if (block === null) return null
  let [from, to] = linesOf(block)
  if (block.dataset.exact !== undefined) {
    const line = from + newlines(before(block, { node, offset }))
    return [line, line]
  }
  for (const inner of block.querySelectorAll<HTMLElement>('[data-lines]')) {
    const [top, bottom] = linesOf(inner)
    if (inner.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) from = Math.max(from, bottom + 1)
    else to = Math.min(to, top - 1)
  }
  return [from, Math.max(from, to)]
}

const cutTo = (quote: string): Pick<FileSelection, 'quote' | 'cut'> => (quote.length <= QUOTE_CHARS ? { quote } : { quote: quote.slice(0, QUOTE_CHARS).replace(/[\uD800-\uDBFF]$/, ''), cut: true })

/**
 * What a selection in a file quotes; `null` — no text of the file. The source goes word for word, with the indent of its
 * first line; of a rendered markdown it is `text`, the words as the person sees them, and the lines of their paragraphs.
 */
export function selectedInFile(range: Range, text: string, box: HTMLElement, look: FileLook, markdown: boolean): FileSelection | null {
  const root = contentOf(box)
  const nodes = textsOf(root)
  const ends = endsOf(range, nodes)
  if (ends === null) return null
  const above = before(root, ends.first)
  const start = squeeze(above).length
  if (markdown && look === 'preview') {
    const first = blockLines(ends.first)
    const last = blockLines(ends.last)
    if (first === null || last === null) return null
    return { ...cutTo(text), from: first[0], to: Math.max(first[0], last[1]), start }
  }
  const upTo = before(root, { node: ends.last.node, offset: ends.last.offset + 1 })
  const line = above.slice(above.lastIndexOf('\n') + 1)
  const quote = (line.trim() === '' ? line : '') + upTo.slice(above.length)
  return { ...cutTo(quote.replace(/\r\n/g, '\n')), from: newlines(above) + 1, to: newlines(upTo) + 1, start }
}

/** The quote in the file as it is now, the match nearest to where it was selected; `null` — it is not there. */
export function findInFile(quote: string, start: number, box: HTMLElement): Range | null {
  const needle = squeeze(quote)
  if (needle === '') return null
  const nodes = textsOf(contentOf(box))
  const text = nodes.map((node) => squeeze(node.data)).join('')
  const next = text.indexOf(needle, start)
  const last = text.lastIndexOf(needle, start)
  if (next < 0 && last < 0) return null
  const at = last < 0 || (next >= 0 && next - start <= start - last) ? next : last
  return rangeAt(nodes, at, needle.length)
}
