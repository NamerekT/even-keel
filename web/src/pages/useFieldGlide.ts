import { useLayoutEffect, useRef, type RefObject } from 'react'
import { motionMs, stillMotion } from '../ui/landing.js'

/**
 * Glides the composer's row to its new height when the draft takes or gives back a line, or folds as the focus leaves:
 * the text stands in its last place at once and only the frame's upper edge moves, the feed with it. The row carries
 * `data-gliding` meanwhile, for its CSS to cut what the edge has not reached. A row that rises by its own CSS
 * (`composer-rise`) has its old height on the first frame, so nothing starts here. A field whose typing renders nothing
 * (`ReplyEditor`) has no `text` to give and calls the returned glide at each input.
 */
export function useFieldGlide(ref: RefObject<HTMLElement | null>, text?: string): () => void {
  const last = useRef<number | null>(null)
  const run = useRef<Animation | null>(null)

  const glide = () => {
    const row = ref.current
    if (row === null) return
    const from = run.current === null ? last.current : row.offsetHeight
    if (run.current !== null) {
      run.current.onfinish = null
      run.current.cancel()
      run.current = null
    }
    const to = row.offsetHeight
    last.current = to
    if (from === null || Math.abs(to - from) < 1 || stillMotion()) {
      delete row.dataset.gliding
      return
    }
    const next = row.animate([{ height: `${from}px` }, { height: `${to}px` }], { duration: motionMs(row, '--motion-fold', 120), easing: 'ease-out' })
    run.current = next
    row.dataset.gliding = ''
    next.onfinish = () => {
      run.current = null
      delete row.dataset.gliding
    }
  }

  useLayoutEffect(glide, [text])

  useLayoutEffect(() => {
    const row = ref.current
    if (row === null) return
    // The height also changes without the text: the window's width, the focus. The last one is where the next glide starts.
    const sizes = new ResizeObserver(() => {
      if (run.current === null) last.current = row.offsetHeight
    })
    sizes.observe(row)
    row.addEventListener('focusout', glide)
    return () => {
      sizes.disconnect()
      row.removeEventListener('focusout', glide)
      run.current?.cancel()
      run.current = null
    }
  }, [])

  return glide
}
