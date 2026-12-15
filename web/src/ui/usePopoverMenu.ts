import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { keepBeside } from './keepBeside.js'
import { fromLayerAbove } from './layers.js'

/**
 * A menu in a popover under its button: it opens placed by `place`, focuses its first live item (a button or a link), closes on a pointer
 * outside its root, as its button is scrolled away (`keepBeside`), on Tab and on Escape (back to the button), and moves between items by arrows.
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
    }
    // One `place` per opening: it is a plain function of the caller, new on every render.
  }, [open])

  const onKeyDown = (event: KeyboardEvent<Menu>) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      // A drawer around would take the same Escape as its own close.
      event.stopPropagation()
      setOpen(false)
      button.current?.focus()
    } else if (event.key === 'Tab') {
      setOpen(false)
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const items = [...(menu.current?.querySelectorAll<HTMLElement>('button, a[href]') ?? [])]
      const at = items.findIndex((item) => item === document.activeElement)
      const next = at + (event.key === 'ArrowDown' ? 1 : -1)
      items[(next + items.length) % items.length]?.focus()
    }
  }

  return { open, setOpen, root, button, menu, onKeyDown }
}
