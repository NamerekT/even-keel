/**
 * Scrolls a textarea so its caret's line stands in the middle, or as near to it as the text's ends let.
 * `setSelectionRange` moves the caret alone, and the browser scrolls to it only with the next letter typed. A textarea
 * tells nothing of where its caret stands, so the text is laid out for a moment in a copy of the field's look
 * (`.chat__mirror`), as wide as the field's own text.
 */
export function centreCaret(box: HTMLTextAreaElement) {
  const at = box.selectionEnd
  const probe = document.createElement('div')
  probe.className = 'chat__mirror'
  probe.ariaHidden = 'true'
  probe.style.cssText = `inset: 0 auto auto 0; box-sizing: border-box; width: ${box.clientWidth}px; visibility: hidden; scrollbar-gutter: auto`
  const mark = document.createElement('span')
  // The zero-width space gives a last empty line its box, and the empty mark on it a place.
  probe.append(box.value.slice(0, at), mark, `${box.value.slice(at)}​`)
  box.after(probe)
  const middle = mark.offsetTop + mark.offsetHeight / 2
  probe.remove()
  box.scrollTop = Math.max(0, middle - box.clientHeight / 2)
}
