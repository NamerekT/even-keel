import { useEffect, useRef } from 'react'

/**
 * A list cut into pages keeps the tallest height it has had, so the arrows of the `Pager` under it stay under the pointer
 * (BTN-2639): a short last page takes no less room, and the page never gets shorter for the moment the rows are replaced,
 * which in WebKit pulls the scroll up. When the top of the list is scrolled away, a short page sits by the pager
 * (`data-held-end`): at the top of the box its rows would be out of sight. `ref` goes on a box that stays from page to
 * page, `hold` is called right before a turn; another width starts over.
 */
export function useHeldHeight<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const width = useRef(0)
  // No dependencies: the box may come on any later render, once the list is read.
  useEffect(() => {
    const box = ref.current
    if (box === null) return
    const resized = new ResizeObserver(() => {
      if (box.offsetWidth === width.current) return
      box.style.minHeight = ''
      box.removeAttribute('data-held-end')
    })
    resized.observe(box)
    return () => resized.disconnect()
  })
  const hold = () => {
    const box = ref.current
    if (box === null) return
    width.current = box.offsetWidth
    box.toggleAttribute('data-held-end', box.getBoundingClientRect().top < 0)
    // Set on the node, not through state, and laid out at once: WebKit lets go of a `min-height` that has had no layout
    // of its own before the rows under it are replaced.
    box.style.minHeight = `${box.offsetHeight}px`
    void box.offsetHeight
  }
  return { ref, hold }
}
