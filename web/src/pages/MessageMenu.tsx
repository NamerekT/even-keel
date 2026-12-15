import { useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react'
import { t } from '../i18n/index.js'
import { keepBeside, standBeside } from '../ui/keepBeside.js'
import { fromLayerAbove } from '../ui/layers.js'
import '../ui/moreMenu.css'

const EDGE = 8

interface Item {
  label: string
  pick: () => void
}

/**
 * The last message of the agent with a menu of its own (BTN-1363): a right click opens "Accept as answer" while
 * `onAccept` is given, and "Copy text" where the page has a clipboard. Text selected in the message keeps the browser's
 * menu, so the selection can be copied; with no item the browser's menu stays too. A finger's long press stays the
 * browser's own, its word selection and callout (BTN-1896): a phone reaches both actions through the message's foot
 * (`MessageFoot`, BTN-1954).
 */
export function MessageMenu({ text, onAccept, children }: { text: string; onAccept?: () => void; children: ReactNode }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const menu = useRef<HTMLUListElement>(null)
  const pointer = useRef('')
  const clipboard = typeof navigator !== 'undefined' && navigator.clipboard !== undefined
  const items: Item[] = [
    ...(onAccept === undefined ? [] : [{ label: t.session.accept, pick: onAccept }]),
    ...(clipboard ? [{ label: t.session.chat.message.copy, pick: () => void navigator.clipboard.writeText(text).catch(() => {}) }] : []),
  ]

  useLayoutEffect(() => {
    const element = menu.current
    const message = root.current
    if (at === null || element === null || message === null) return
    element.showPopover()
    // Placed anew, the menu keeps to the pressed point of the message, wherever the message has moved.
    const pressed = at.y - message.getBoundingClientRect().top
    const stand = () => {
      const y = message.getBoundingClientRect().top + pressed
      element.style.left = `${Math.min(Math.max(EDGE, at.x), window.innerWidth - element.offsetWidth - EDGE)}px`
      standBeside(element, { top: y, bottom: y }, 0)
    }
    stand()
    const leave = keepBeside(message, element, stand, () => setAt(null))
    element.querySelector<HTMLElement>('button')?.focus({ preventScroll: true })
    const away = (event: Event) => {
      if (!(event.target instanceof Node && element.contains(event.target)) && !fromLayerAbove(element, event.target)) setAt(null)
    }
    document.addEventListener('pointerdown', away)
    return () => {
      document.removeEventListener('pointerdown', away)
      leave()
      if (element.matches(':popover-open')) element.hidePopover()
    }
  }, [at])

  const onContextMenu = (event: MouseEvent<HTMLDivElement>) => {
    // Android's long press fires `contextmenu` too: preventing it would take the word selection away.
    const touch = (event.nativeEvent as { pointerType?: string }).pointerType === 'touch' || pointer.current === 'touch'
    if (items.length === 0 || touch || selectedInside(root.current)) return
    event.preventDefault()
    if (at === null) setAt({ x: event.clientX, y: event.clientY })
  }

  const onKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      // The chat window around would take the same Escape as its own close.
      event.stopPropagation()
      setAt(null)
    } else if (event.key === 'Tab') {
      setAt(null)
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const buttons = [...(menu.current?.querySelectorAll<HTMLElement>('button') ?? [])]
      const now = buttons.findIndex((button) => button === document.activeElement)
      buttons[(now + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus()
    }
  }

  return (
    <div
      ref={root}
      className="message-menu"
      onContextMenu={onContextMenu}
      onPointerDown={(event: PointerEvent<HTMLDivElement>) => {
        pointer.current = event.pointerType
      }}
    >
      {children}
      <ul ref={menu} popover="manual" role="menu" aria-label={t.session.chat.message.menu} className="more-menu__list" onKeyDown={onKeyDown}>
        {at !== null &&
          items.map((item) => (
            <li key={item.label} role="none">
              <button
                type="button"
                role="menuitem"
                className="more-menu__item"
                onClick={() => {
                  setAt(null)
                  item.pick()
                }}
              >
                <span className="more-menu__label">{item.label}</span>
              </button>
            </li>
          ))}
      </ul>
    </div>
  )
}

function selectedInside(element: HTMLElement | null): boolean {
  const selection = document.getSelection()
  if (element === null || selection === null || selection.isCollapsed || selection.toString().trim() === '') return false
  return element.contains(selection.anchorNode) || element.contains(selection.focusNode)
}
