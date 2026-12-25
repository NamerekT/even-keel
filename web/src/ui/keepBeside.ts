const EDGE = 8
const GAP = 4
/** How long a phone's keyboard may go on moving the page after a focus or a resize. */
const SETTLE_MS = 1000
/** iOS may send no event with the keyboard's final numbers, and a chat window moves by its own timers: look again. */
const LOOK_AGAIN_MS = [50, 150, 300, 500, 800, SETTLE_MS]
const TYPING = 'input, textarea, [contenteditable]:not([contenteditable="false"])'

/** The part of the window the keyboard leaves in view, in the coordinates of `position: fixed`; the whole window under a pinch zoom. */
function visibleBand(): { top: number; bottom: number } {
  const viewport = window.visualViewport
  if (viewport == null || viewport.scale !== 1) return { top: 0, bottom: window.innerHeight }
  return { top: viewport.offsetTop, bottom: Math.min(window.innerHeight, viewport.offsetTop + viewport.height) }
}

/**
 * Puts a popover under its anchor, above it when only there it fits, inside the part of the window the keyboard leaves.
 * A list taller than either side takes the roomier one, cut to it, and scrolls inside. A `whole` one is not cut but
 * moved over the anchor, as far as it needs: a tip takes no pointer, so what is cut off it could not be scrolled to.
 */
export function standBeside(element: HTMLElement, at: { top: number; bottom: number }, gap = GAP, whole = false): void {
  element.style.maxHeight = ''
  const height = element.offsetHeight
  const band = visibleBand()
  const start = Math.max(at.bottom + gap, band.top + EDGE)
  const end = Math.min(at.top - gap, band.bottom - EDGE)
  const below = band.bottom - EDGE - start
  const above = end - band.top - EDGE
  const down = height <= below || below >= above
  if (whole) {
    const top = Math.min(down ? start : end - height, band.bottom - EDGE - height)
    element.style.top = `${Math.max(band.top + EDGE, top)}px`
    return
  }
  const room = Math.max(0, down ? below : above)
  if (height > room) element.style.maxHeight = `${room}px`
  element.style.top = `${down ? start : end - Math.min(height, room)}px`
}

/** As `standBeside`, but over the anchor wherever it fits there: for a menu of the page's bottom. */
export function standOver(element: HTMLElement, at: { top: number; bottom: number }): void {
  element.style.maxHeight = ''
  const top = Math.min(at.top - GAP, visibleBand().bottom - EDGE) - element.offsetHeight
  if (top < visibleBand().top + EDGE) standBeside(element, at)
  else element.style.top = `${top}px`
}

/** The strip of the dimmed page left over a sheet of full height, as in `bottomSheet.css`, px. */
const OVER_SHEET = 48

/**
 * Holds a sheet of the screen's bottom on a phone's keyboard while one is up, no taller than the room over it (BTN-2247):
 * the keyboard covers the window's bottom without a word to the layout. With none the sheet's own CSS places it.
 * `placed` is called each time its room was set.
 */
export function standOnKeyboard(sheet: HTMLElement, placed?: () => void): () => void {
  const viewport = window.visualViewport
  if (viewport == null) return () => {}
  let timers: ReturnType<typeof setTimeout>[] = []
  const stand = () => {
    const { top, bottom } = visibleBand()
    const up = window.innerHeight - (bottom - top) > 1
    sheet.style.bottom = up ? `${window.innerHeight - bottom}px` : ''
    sheet.style.maxHeight = up ? `${bottom - top - OVER_SHEET}px` : ''
    placed?.()
  }
  const stopLooking = () => timers.forEach(clearTimeout)
  const lookAgain = () => {
    stopLooking()
    timers = LOOK_AGAIN_MS.map((ms) => setTimeout(stand, ms))
  }
  const resized = () => {
    stand()
    lookAgain()
  }
  stand()
  viewport.addEventListener('resize', resized)
  viewport.addEventListener('scroll', stand)
  sheet.addEventListener('focusin', lookAgain)
  sheet.addEventListener('focusout', lookAgain)
  return () => {
    stopLooking()
    viewport.removeEventListener('resize', resized)
    viewport.removeEventListener('scroll', stand)
    sheet.removeEventListener('focusin', lookAgain)
    sheet.removeEventListener('focusout', lookAgain)
  }
}

/**
 * The one rule of when an open list, menu or tip leaves its anchor (EKR-208). The user's scroll that moves the anchor and
 * a new width of the window close it. A phone's keyboard, raised by the list's own field or hidden as the focus goes to
 * the list, resizes the window and scrolls the page too: then the list is placed anew and stays. Such a move is told by
 * a new height alone, or by a scroll soon after a focus or a resize with no wheel or finger on the page.
 * Call it once the list is placed and its search field has the focus, but before a menu takes the focus off a text field.
 */
export function keepBeside(anchor: Element, element: HTMLElement, place: () => void, close: () => void): () => void {
  const viewport = window.visualViewport
  const width = window.innerWidth
  let keyboardUntil = -Infinity
  let timers: ReturnType<typeof setTimeout>[] = []
  const where = () => {
    const at = anchor.getBoundingClientRect()
    const band = visibleBand()
    return [at.left, at.top, at.bottom, band.top, band.bottom].join()
  }
  let placed = where()
  const follow = () => {
    const now = where()
    if (now === placed) return
    placed = now
    place()
  }
  const stopLooking = () => {
    timers.forEach(clearTimeout)
    timers = []
  }
  const expectKeyboard = () => {
    keyboardUntil = Date.now() + SETTLE_MS
    stopLooking()
    timers = LOOK_AGAIN_MS.map((ms) => setTimeout(follow, ms))
  }
  const resized = () => {
    if (window.innerWidth !== width) return close()
    expectKeyboard()
    follow()
  }
  const scrolled = (event: Event) => {
    if (!(event.target instanceof Node && event.target.contains(anchor))) return
    if (Date.now() < keyboardUntil) follow()
    else close()
  }
  const byHand = (event: Event) => {
    if (event.target instanceof Node && element.contains(event.target)) return
    keyboardUntil = -Infinity
    stopLooking()
  }
  const byHandOptions = { capture: true, passive: true }

  const keyboardUp = viewport != null && viewport.scale === 1 && window.innerHeight - viewport.height > 1
  if (keyboardUp || document.activeElement?.matches(TYPING) === true) expectKeyboard()
  document.addEventListener('scroll', scrolled, true)
  document.addEventListener('wheel', byHand, byHandOptions)
  document.addEventListener('touchmove', byHand, byHandOptions)
  window.addEventListener('resize', resized)
  viewport?.addEventListener('resize', resized)
  viewport?.addEventListener('scroll', follow)
  return () => {
    stopLooking()
    document.removeEventListener('scroll', scrolled, true)
    document.removeEventListener('wheel', byHand, byHandOptions)
    document.removeEventListener('touchmove', byHand, byHandOptions)
    window.removeEventListener('resize', resized)
    viewport?.removeEventListener('resize', resized)
    viewport?.removeEventListener('scroll', follow)
  }
}
