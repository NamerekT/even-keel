import { useLayoutEffect, useRef, type RefObject } from 'react'
import { motionMs, stillMotion } from '../ui/landing.js'
import { useFocusBack } from './useCardRows.js'

/** Where the text stands in the section and how tall the section is; `null` — the text is cut by its own scroll. */
interface Place {
  text: number
  height: number
}

/**
 * The description's view and its editor take each other's place (BTN-2233): the text glides from where it stood to where
 * it stands now, and what is under the section with it. The way back returns the card's scroll and the focus as well.
 * Call `before` right before the swap.
 */
export function useDescriptionSwap(open: boolean): { section: RefObject<HTMLElement | null>; button: RefObject<HTMLButtonElement | null>; before: () => void } {
  const section = useRef<HTMLElement>(null)
  const { button, keep } = useFocusBack<HTMLButtonElement>(open)
  const from = useRef<Place | null>(null)
  const scroll = useRef<number | null>(null)
  const last = useRef(open)

  useLayoutEffect(() => {
    const node = section.current
    if (last.current === open || node === null) return
    last.current = open
    const body = scrollerOf(node)
    if (!open && body !== null && scroll.current !== null) body.scrollTop = scroll.current
    const old = from.current
    const now = placeOf(node)
    from.current = null
    if (old === null || now === null || stillMotion()) return
    const down = now.text - old.text
    const taller = now.height - old.height
    const timing = { duration: motionMs(node, '--motion-fold', 120), easing: 'ease-out' }
    if (open) {
      // The box comes out from over the toolbar, and what is under the section leaves its place to the foot.
      node.querySelector('.description__box')!.animate([{ marginTop: `${-down}px` }, {}], timing)
      node.querySelector('.description')!.animate([{ marginBottom: `${down - taller}px` }, {}], timing)
      node.querySelector('.description__foot')!.animate([{ opacity: 0 }, {}], timing)
      return
    }
    const top = Math.max(0, -down)
    node.querySelector('.description__view')!.animate([{ paddingTop: `${top}px`, marginBottom: `${-taller - top}px` }, {}], timing)
  }, [open])

  const before = () => {
    const node = section.current
    if (node === null) return
    from.current = placeOf(node)
    if (!open) scroll.current = scrollerOf(node)?.scrollTop ?? null
    // A save that lands after the person went elsewhere leaves the focus there.
    const focus = document.activeElement
    if (open && (focus === document.body || node.contains(focus))) keep()
  }
  return { section, button, before }
}

const scrollerOf = (node: HTMLElement) => node.closest<HTMLElement>('.task-card__body')

function placeOf(section: HTMLElement): Place | null {
  const { top, height } = section.getBoundingClientRect()
  const box = section.querySelector<HTMLElement>('.description__box')
  if (box !== null) {
    if (box.scrollHeight > box.clientHeight + 1) return null
    return { text: box.getBoundingClientRect().top + box.clientTop + parseFloat(getComputedStyle(box).paddingTop) - top, height }
  }
  const view = section.querySelector('.description__view')
  return view === null ? null : { text: view.getBoundingClientRect().top - top, height }
}
