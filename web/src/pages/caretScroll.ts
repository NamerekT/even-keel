/** Scrolls a textarea so its caret's line stands in the middle, or as near to it as the text's ends let. */
export function centreCaret(box: HTMLTextAreaElement) {
  const { top, height } = caretLine(box)
  box.scrollTop = Math.max(0, top + height / 2 - box.clientHeight / 2)
}

/** Scrolls a textarea no further than its caret's line needs to be seen whole; at the text's end, to the very end. */
export function revealCaret(box: HTMLTextAreaElement) {
  if (box.selectionEnd === box.value.length) {
    box.scrollTop = box.scrollHeight
    return
  }
  if (box.scrollHeight <= box.clientHeight) return
  const { top, height } = caretLine(box)
  if (top < box.scrollTop) box.scrollTop = top
  else if (top + height > box.scrollTop + box.clientHeight) box.scrollTop = top + height - box.clientHeight
}

/**
 * Where the caret's line stands in the text. `setSelectionRange` moves the caret alone, and the browser scrolls to it
 * only with the next letter typed. A textarea tells nothing of where its caret stands, so the text is laid out for a
 * moment in a copy of the field's look (`.chat__mirror`), as wide as the field's own text.
 */
function caretLine(box: HTMLTextAreaElement): { top: number; height: number } {
  const at = box.selectionEnd
  const probe = document.createElement('div')
  probe.className = 'chat__mirror'
  probe.ariaHidden = 'true'
  probe.style.cssText = `inset: 0 auto auto 0; box-sizing: border-box; width: ${box.clientWidth}px; visibility: hidden; scrollbar-gutter: auto`
  const mark = document.createElement('span')
  // The zero-width space gives a last empty line its box, and the empty mark on it a place.
  probe.append(box.value.slice(0, at), mark, `${box.value.slice(at)}​`)
  box.after(probe)
  const line = { top: mark.offsetTop, height: mark.offsetHeight }
  probe.remove()
  return line
}
