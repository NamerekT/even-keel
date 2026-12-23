import { useLayoutEffect, useRef, type RefObject } from 'react'
import { viewOf } from './unfold.js'

/**
 * What a switch opens (a group of settings, a tab, a wizard's step) is read from its start: when `key` changes while the
 * scroller stands further down the old content, it goes back to its top before the paint. Content whose head is on
 * screen moves nothing. `from` other than the key makes the first render a switch too: a page opened from another one.
 * `hold` leaves a switch where it is: the browser's Back, which returns to the old place by itself.
 */
export function useTopOnSwitch(ref: RefObject<HTMLElement | null>, key: unknown, { from = key, hold = false }: { from?: unknown; hold?: boolean } = {}): void {
  const last = useRef(from)
  // Measured while the old content still stands: a short new one, such as a group with its loader, clamps the scroll and
  // brings the head back on screen, and the browser's scroll anchoring then carries the page down as the data grows in.
  const wasPast = last.current !== key && isPast(ref.current)
  useLayoutEffect(() => {
    if (last.current === key) return
    last.current = key
    const element = ref.current
    if (element === null || hold) return
    if (wasPast || isPast(element)) viewOf(element).scroller.scrollTo({ top: 0, behavior: 'instant' })
  }, [key])
}

/** The content's head is above what the scroller shows. */
function isPast(element: HTMLElement | null): boolean {
  return element !== null && element.getBoundingClientRect().top < viewOf(element).top
}
