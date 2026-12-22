import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { keepBeside } from './keepBeside.js'
import { fromLayerAbove } from './layers.js'

/** The item a key moves to from item `at` (-1 — none) of `count`: arrows go round, Home and End to the edges; `undefined` — not a key of the menu. */
export function menuStep(key: string, at: number, count: number): number | undefined {
  if (count === 0) return undefined
  if (key === 'ArrowDown') return (at + 1) % count
  if (key === 'ArrowUp') return at <= 0 ? count - 1 : at - 1
  if (key === 'Home') return 0
  return key === 'End' ? count - 1 : undefined
}

/**
 * A menu in a popover under its button: it opens placed by `place`, focuses its first live item (a button or a link), closes on a pointer
 * outside its root, as its button is scrolled away (`keepBeside`), on Tab and on Escape, and moves between items by `menuStep`. However it
 * closes, a focus it held goes back to the button.
 */
export function usePopoverMenu<Menu extends HTMLElement>(place: (menu: HTMLElement, at: DOMRect) => void) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const menu = useRef<Menu>(null)

  useLayoutEffect(() => {
    const element = menu.current
    const owner = button.current
    if (!open || element === null || owner === null) return
    element.showPopover()
    const stand = () => place(element, owner.getBoundingClientRect())
    stand()
    const leave = keepBeside(owner, element, stand, () => setOpen(false))
    element.querySelector<HTMLElement>('button:not([aria-disabled="true"]), a[href]')?.focus({ preventScroll: true })
    const away = (event: Event) => {
      if (!(event.target instanceof Node && root.current?.contains(event.target)) && !fromLayerAbove(root.current, event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', away)
    return () => {
      document.removeEventListener('pointerdown', away)
      leave()
      if (element.matches(':popover-open')) element.hidePopover()
      // React has taken the items out by now, and the focus with them: the browser's own way back finds nothing to return.
      const focused = document.activeElement
      if (focused === null || focused === document.body || element.contains(focused)) owner.focus({ preventScroll: true })
    }
    // One `place` per opening: it is a plain function of the caller, new on every render.
  }, [open])

  const onKeyDown = (event: KeyboardEvent<Menu>) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      // A drawer around would take the same Escape as its own close.
      event.stopPropagation()
      setOpen(false)
    } else if (event.key === 'Tab') {
      setOpen(false)
    } else {
      const items = [...(menu.current?.querySelectorAll<HTMLElement>('button, a[href]') ?? [])]
      const next = menuStep(event.key, items.findIndex((item) => item === document.activeElement), items.length)
      if (next === undefined) return
      event.preventDefault()
      items[next]!.focus()
    }
  }

  return { open, setOpen, root, button, menu, onKeyDown }
}
