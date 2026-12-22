import { flushSync } from 'react-dom'

/** Calls `done` two frames from now: the first lays the change out whole, by the second its sizes are recorded (BTN-1935). */
export function afterLayout(done: () => void): () => void {
  let frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(done)
  })
  return () => cancelAnimationFrame(frame)
}

/**
 * Makes a change that gives a block of the chat's feed another height with the read lines held (EKR-250): the feed has
 * no scroll anchoring of its own. A block above the middle of the view grows upward, so the lines under it stay; a lower
 * one grows downward.
 */
export function growInPlace(block: HTMLElement | null, change: () => void): void {
  const list = block?.closest<HTMLElement>('.transcript__scroll')
  if (block === null || list == null) return change()
  const end = block.getBoundingClientRect().bottom
  flushSync(change)
  if (end >= list.getBoundingClientRect().top + list.clientHeight / 2) return
  const grown = block.getBoundingClientRect().bottom - end
  if (grown !== 0) list.scrollTop += grown
}

/** A feed with no scroll event for this long after the finger was lifted is at rest, ms: the last pixels of a coast come up to half a second apart. */
const REST_MS = 1000
/** The same silence after a `scrollend`, ms: the browser sends one for the page's own `scrollTop` too, in the middle of a coast. */
const ENDED_MS = 100

/**
 * Follows the block's feed from now on and returns what makes the block's one late change by `growInPlace` (EKR-251).
 * While the feed coasts after a flick, Safari on an iPhone goes back to its own place 1–3 frames after a `scrollTop`
 * set by the page, so the change waits for the feed's rest, or until the whole block is under the view, where its growth
 * moves nothing in sight. An aborted `signal` drops the change and stops following.
 */
export function growAtRest(block: HTMLElement | null, signal: AbortSignal): (change: () => void) => void {
  const list = block?.closest<HTMLElement>('.transcript__scroll')
  if (block === null || list == null) return (change) => growInPlace(block, change)
  const following = new AbortController()
  const heard = { signal: following.signal, passive: true }
  let coasting = false
  let held: (() => void) | null = null
  let timer: ReturnType<typeof setTimeout> | undefined

  const stop = () => {
    clearTimeout(timer)
    following.abort()
  }
  const make = (change: () => void) => {
    stop()
    growInPlace(block, change)
  }
  const rest = () => {
    coasting = false
    if (held !== null) make(held)
  }
  const coast = (silence = REST_MS) => {
    clearTimeout(timer)
    coasting = true
    timer = setTimeout(rest, silence)
  }
  const underView = () => block.getBoundingClientRect().top >= list.getBoundingClientRect().top + list.clientHeight
  const lifted = (event: Event) => {
    if ((event as TouchEvent).touches.length === 0) coast()
  }

  // On the touched node itself: one that leaves the page under the finger gets its events, but they no longer reach the feed.
  list.addEventListener('touchstart', ({ target }) => {
    target?.addEventListener('touchend', lifted, heard)
    target?.addEventListener('touchcancel', lifted, heard)
  }, heard)
  list.addEventListener('scroll', () => {
    if (!coasting) return
    coast()
    if (held !== null && underView()) make(held)
  }, heard)
  list.addEventListener('scrollend', () => coasting && coast(ENDED_MS), heard)
  signal.addEventListener('abort', stop, heard)

  return (change) => {
    if (coasting && !underView()) held = change
    else make(change)
  }
}
