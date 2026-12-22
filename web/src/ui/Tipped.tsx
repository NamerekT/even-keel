import { createElement, useId, useRef, type FocusEvent, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react'
import { opensBlock } from './press.js'
import { useTip, type TipAlign } from './useTip.js'
import './tip.css'

interface TippedProps {
  tip: ReactNode
  /** The children hold nothing to focus: the wrapper takes the focus itself, so the tip is reachable from the keyboard. */
  focusable?: boolean
  align?: TipAlign
  /** Spans instead of divs, for a place that takes only phrasing content, such as inside a button; the tip then holds only spans too. */
  inline?: boolean
  /** Keep the tip shut, e.g. while a menu opened by the same press is up. */
  off?: boolean
  /** A press does its work now, such as a send: it shuts the tip, which else covers what the press brought, on a touch screen until the next one. */
  acts?: boolean
  className?: string
  children: ReactNode
}

/**
 * Its children with a tip under them, closed by Escape — not the browser's `title`.
 * Pointing opens it once the pointer rests (`OPEN_DELAY_MS`), at once right after another tip; the keyboard's focus or a press opens it at once, and a second tap of a finger shuts it.
 * Inside a pressable block (`press.ts`) the press opens the block, and with `acts` it does the button's work, so there only pointing and the keyboard's focus open the tip.
 */
export function Tipped({ tip, focusable = false, align = 'end', inline = false, off = false, acts = false, className, children }: TippedProps) {
  const { shown, anchor, tip: tipRef, show, point, hide, close } = useTip<HTMLElement, HTMLElement>(!off, align)
  const id = useId()
  // A finger that taps an open tip shuts it; a mouse has already opened it by pointing.
  const tapped = useRef(false)
  const tag = inline ? 'span' : 'div'
  return createElement(
    tag,
    {
      ref: anchor,
      className: className === undefined ? 'tipped' : `tipped ${className}`,
      tabIndex: focusable ? 0 : undefined,
      // Read by the `double` hint of `npm run shot`: a shut tip cannot open under a `title`.
      'data-off': off || undefined,
      'aria-describedby': id,
      onMouseEnter: point,
      onMouseLeave: hide,
      // Only the keyboard's: a press opens it by its click, and a focus given back by a window that closed opens nothing.
      onFocus: (event: FocusEvent) => event.target.matches(':focus-visible') && show(),
      onBlur: hide,
      onPointerDown: (event: PointerEvent) => {
        tapped.current = event.pointerType === 'touch' && shown
      },
      onClick: (event: MouseEvent) => (acts || opensBlock(event.target) || tapped.current ? close() : show()),
      onKeyDown: (event: KeyboardEvent) => {
        if (event.key !== 'Escape' || !shown) return
        event.preventDefault()
        event.stopPropagation()
        close()
      },
    },
    children,
    createElement(tag, { id, hidden: true }, tip),
    shown && createElement(tag, { ref: tipRef, popover: 'manual', className: 'tip', role: 'tooltip' }, tip),
  )
}
