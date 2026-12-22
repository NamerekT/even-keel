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

/**
 * Where a window of `size` stands at the quoted lines: over the first, under the last when the feed's visible part
 * `view` has no room above, and at the edge of `view` when neither fits or the quote is scrolled away. Without lines
 * it stands over the message field, `field`.
 */
export function windowSpot(rects: DOMRect[], size: { width: number; height: number }, view: DOMRect, field: DOMRect): { left: number; top: number } {
  const first = rects[0]
  const last = rects.at(-1)
  const least = Math.max(EDGE, view.top)
  const most = Math.max(EDGE, view.bottom - size.height)
  if (first === undefined || last === undefined) return { left: field.left, top: Math.max(EDGE, field.top - POINTER_GAP - size.height) }
  const above = first.top - POINTER_GAP - size.height
  const below = last.bottom + POINTER_GAP
  const top = above >= least && above <= most ? above : above > most ? most : Math.max(EDGE, Math.min(Math.max(below, least), most))
  const left = first.left + first.width / 2 - size.width / 2
  return { left: Math.max(view.left + EDGE, Math.min(left, view.right - EDGE - size.width)), top }
}
