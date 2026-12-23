import { useLayoutEffect, useRef, type RefObject } from 'react'
import { stillMotion } from './landing.js'

/** Longer than any `--motion-*` a glide takes: past it the element gets its own height back even without `transitionend`. */
const GUARD_MS = 600
/** How long after a switch the content's own changes glide too: long enough for a tab's first answer (BTN-1499). */
export const FOLLOW_MS = 2000

interface Glider {
  /** Glides from the height last seen to the content's own one. */
  start: () => void
  /** The content changed: a new glide, or the one under way turned toward the new height from where the element is. */
  follow: () => void
  /** Ends the glide; the next one starts from the height reached. */
  stop: () => void
}

/** The height the element was last seen at, written by its ResizeObserver between the glides. */
interface Seen {
  height: number | null
  gliding: boolean
}

function gliderOf(element: HTMLElement, seen: Seen): Glider {
  let guard: ReturnType<typeof setTimeout> | undefined
  // The height on screen when the glide ends: the content's own at the end, the one reached so far when the glide is
  // cut short, so the next one starts where this one stopped.
  const finish = (reached: number | null) => {
    clearTimeout(guard)
    element.removeEventListener('transitionend', onEnd)
    element.style.height = ''
    delete element.dataset.gliding
    seen.gliding = false
    seen.height = reached ?? element.offsetHeight
  }
  const onEnd = (event: TransitionEvent) => {
    if (event.target === element && event.propertyName === 'height') finish(null)
  }
  // Glides from `start` to the content's own height; false when they already match. Going through no height of its
  // own drops a running transition, so a glide under way starts over from `start` rather than queueing.
  const glide = (start: number) => {
    element.style.height = ''
    const to = element.offsetHeight
    if (Math.abs(to - start) < 1) return false
    element.style.height = `${start}px`
    void element.offsetHeight
    element.style.height = `${to}px`
    element.dataset.gliding = ''
    seen.gliding = true
    element.addEventListener('transitionend', onEnd)
    clearTimeout(guard)
    guard = setTimeout(() => finish(null), GUARD_MS)
    return true
  }
  return {
    start: () => void (seen.height !== null && glide(seen.height)),
    // Mid-glide the element stands where the glide got to; after it, the ResizeObserver has not yet seen the change.
    follow: () => {
      const now = seen.gliding ? element.offsetHeight : seen.height
      if (now !== null && !glide(now) && seen.gliding) finish(null)
    },
    stop: () => void (seen.gliding && finish(element.offsetHeight)),
  }
}

/** How much the glides under way inside `root` have yet to add to its height, px; less than 0 — they shrink it. */
export function leftToGlide(root: HTMLElement): number {
  let left = 0
  for (const each of root.querySelectorAll<HTMLElement>('[data-gliding]')) left += (parseFloat(each.style.height) || 0) - each.offsetHeight
  return left
}

/** Keeps `seen` at the element's height and tells of its content's changes; the glide's own writes are its style attribute. */
function watch(element: HTMLElement, seen: Seen, onChange: () => void): () => void {
  const resizes = new ResizeObserver(() => {
    if (!seen.gliding) seen.height = element.offsetHeight
  })
  resizes.observe(element)
  const changes = new MutationObserver((records) => {
    if (records.some((record) => record.target !== element || record.type !== 'attributes')) onChange()
  })
  changes.observe(element, { childList: true, subtree: true, characterData: true, attributes: true })
  return () => {
    resizes.disconnect()
    changes.disconnect()
  }
}

/**
 * Glides the element's height from the old content's to the new one's when `key` changes (a tab), instead of a jump.
 * The element needs a `transition` on `height` in its CSS; while it glides, a child with `overflow: auto` shrinks.
 * A height that stays (a full-screen dialog) and reduced motion change nothing, and neither does an effect run again
 * for the same key: StrictMode's second run comes after a dialog's `showModal` and would glide it up from 0.
 * For `FOLLOW_MS` after the switch a change of the content (rows that replace a tab's "Loading…") glides as well:
 * mid-glide it turns the glide toward the new height from where the element is, after it starts a new one. The glide
 * holds the element's own size, so the change is heard inside it; later changes (typing) are left to the content.
 * While it glides the element carries `data-gliding`, for its CSS to keep a scrollbar from flashing in the cut content.
 */
export function useHeightGlide(ref: RefObject<HTMLElement | null>, key: unknown): void {
  const seen = useRef<Seen>({ height: null, gliding: false })
  const follow = useRef<(() => void) | null>(null)
  const last = useRef(key)

  useLayoutEffect(() => (ref.current === null ? undefined : watch(ref.current, seen.current, () => follow.current?.())), [])

  useLayoutEffect(() => {
    const element = ref.current
    if (last.current === key) return
    last.current = key
    if (element === null || seen.current.height === null || stillMotion()) return
    const glider = gliderOf(element, seen.current)
    glider.start()
    follow.current = glider.follow
    const stop = setTimeout(() => (follow.current = null), FOLLOW_MS)
    return () => {
      clearTimeout(stop)
      follow.current = null
      glider.stop()
    }
  }, [key])
}

/**
 * The same glide for a place whose content changes by itself at any time (`Glide`): every change of its height is one.
 * The height is read as the change lands, before the paint; a fold inside, which grows from nothing on its own, starts
 * no second glide, for its height at that moment is still the old one.
 */
export function useRoomGlide(ref: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const element = ref.current
    if (element === null) return
    const seen: Seen = { height: element.offsetHeight, gliding: false }
    const glider = gliderOf(element, seen)
    const unwatch = watch(element, seen, () => {
      if (!stillMotion()) glider.follow()
    })
    return () => {
      unwatch()
      glider.stop()
    }
  }, [])
}
