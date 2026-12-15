/** A finger that rested this long before it moved is a long press: in a field iOS then moves the caret. */
const LONG_PRESS_MS = 400

/** Something is selected: a drag may be the selection's handle. A field's own selection is not the document's. */
function selecting() {
  const field = document.activeElement
  if (field instanceof HTMLTextAreaElement && field.selectionStart !== field.selectionEnd) return true
  return document.getSelection()?.isCollapsed === false
}

/** Whether the element or a box around it, short of the page itself, scrolls along the drag. */
function scrolls(from: Element, sideways: boolean) {
  for (let box: Element | null = from; box !== null && box !== document.body; box = box.parentElement) {
    const spare = sideways ? box.scrollWidth - box.clientWidth : box.scrollHeight - box.clientHeight
    if (spare <= 1) continue
    const { overflowX, overflowY } = getComputedStyle(box)
    if (/auto|scroll/.test(sideways ? overflowX : overflowY)) return true
  }
  return false
}

/**
 * While `active`, keeps a one-finger drag that nothing under it can scroll from the browser: over an open keyboard iOS
 * would pan the visible part across the whole page with it, `overflow: hidden` or not (EKR-212). A box that does scroll
 * keeps the drag at its end by its own `overscroll-behavior`. Taps, a pinch, a selection's handles and a long press in
 * a field stay the browser's. Returns the release.
 */
export function holdPan(active: () => boolean) {
  let start: { x: number; y: number; at: number; moved: boolean } | null = null
  const touchStart = (event: TouchEvent) => {
    const finger = event.touches.length === 1 && !selecting() ? event.touches[0] : undefined
    start = finger === undefined ? null : { x: finger.clientX, y: finger.clientY, at: event.timeStamp, moved: false }
  }
  const touchMove = (event: TouchEvent) => {
    const finger = event.touches[0]
    const { target } = event
    if (start === null || finger === undefined || event.touches.length > 1) return
    // Only the first move tells a long press: a drag held since then goes on being held.
    if (!start.moved && target instanceof HTMLTextAreaElement && event.timeStamp - start.at >= LONG_PRESS_MS) {
      start = null
      return
    }
    start.moved = true
    if (!event.cancelable || !(target instanceof Element) || !active()) return
    const sideways = Math.abs(finger.clientX - start.x) > Math.abs(finger.clientY - start.y)
    if (!scrolls(target, sideways)) event.preventDefault()
  }
  document.addEventListener('touchstart', touchStart, { passive: true })
  document.addEventListener('touchmove', touchMove, { passive: false })
  return () => {
    document.removeEventListener('touchstart', touchStart)
    document.removeEventListener('touchmove', touchMove)
  }
}
