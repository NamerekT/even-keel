/** The least distance of a popover from the window's edge, px. */
export const EDGE = 8
/** Between a popover and the lines of the selection it stands at, px. */
export const POINTER_GAP = 6

/**
 * The selected parts of the range's text, line by line. Not `range.getClientRects()` alone: a wholly selected element
 * gives its whole box there, before its lines, and a paragraph's box is no first line.
 */
export function textRects(range: Range): DOMRect[] {
  const rects: DOMRect[] = []
  const take = (part: Range) => rects.push(...[...part.getClientRects()].filter((rect) => rect.width > 0 || rect.height > 0))
  const scope = range.commonAncestorContainer
  if (scope.nodeType === Node.TEXT_NODE) {
    take(range)
    return rects
  }
  const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT)
  const part = document.createRange()
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if (!range.intersectsNode(node)) {
      if (rects.length > 0) break
      continue
    }
    part.selectNodeContents(node)
    if (node === range.startContainer) part.setStart(node, range.startOffset)
    if (node === range.endContainer) part.setEnd(node, range.endOffset)
    take(part)
  }
  return rects
}

/** The lines a reply's window has to have room for on its side of the quote, or it takes the other one. */
const LEAST_ROWS = 4
/** The lines after which its text scrolls inside, however much room there is. */
const MOST_ROWS = 8

export interface WindowSpot {
  left: number
  /** Where the window stands to the quote: it hangs by the edge at it and grows away from it. */
  side: 'above' | 'below'
  /** That edge, px from the top of the page's window. */
  edge: number
  /** How many lines of text the room there has. */
  rows: number
}

/**
 * Where a reply's window stands at the quoted lines: over the first, under the last when the feed's visible part `view`
 * has no room above for `LEAST_ROWS`, unless there is less under it; at the edge of `view` when the quote is scrolled
 * past it or leaves no room at all. Without lines it stands over the message field, `field`. `size.frame` is the
 * window's height without the text: how much is written is not asked, so typing never changes the side.
 */
export function windowSpot(rects: DOMRect[], size: { width: number; frame: number; line: number }, view: DOMRect, field: DOMRect): WindowSpot {
  const lines = (room: number) => Math.floor((room - size.frame) / size.line)
  const rows = (room: number) => Math.max(1, Math.min(lines(room), MOST_ROWS))
  const first = rects[0]
  const last = rects.at(-1)
  if (first === undefined || last === undefined) {
    const edge = field.top - POINTER_GAP
    return { left: field.left, side: 'above', edge, rows: rows(edge - EDGE) }
  }
  const least = Math.max(EDGE, view.top)
  const middle = first.left + first.width / 2 - size.width / 2
  const left = Math.max(view.left + EDGE, Math.min(middle, view.right - EDGE - size.width))
  const over = Math.min(first.top - POINTER_GAP, view.bottom)
  const under = Math.max(last.bottom + POINTER_GAP, least)
  const above = over - least
  const below = view.bottom - under
  if (lines(Math.max(above, below)) < 1) return { left, side: 'above', edge: view.bottom, rows: rows(view.bottom - least) }
  if (lines(above) >= LEAST_ROWS || above >= below) return { left, side: 'above', edge: over, rows: rows(above) }
  return { left, side: 'below', edge: under, rows: rows(below) }
}
