import { useEffect, useLayoutEffect, useRef, type DragEvent, type MouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { motionMs, stillMotion } from '../ui/landing.js'

/** The corners of the window the small chat and its bubble stand in while the side panel takes all of it (BTN-2220). */
export const CORNERS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const
export type Corner = (typeof CORNERS)[number]

type Box = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>

/** A press that moved less than this, px, is a click on what is under it. */
const GRIP = 4
/** `--motion-appear` when the page's cannot be read, ms. */
const GLIDE_MS = 200

/** The corner of `room` nearest to the middle of `box`. */
export function cornerAt(box: Box, room: Box): Corner {
  const left = box.left + box.width / 2 < room.left + room.width / 2
  const top = box.top + box.height / 2 < room.top + room.height / 2
  return `${top ? 'top' : 'bottom'}-${left ? 'left' : 'right'}`
}

/** The shift of `box` by `x`, `y`, cut short where it would leave `room`. */
export function shiftWithin(box: Box, room: Box, x: number, y: number): { x: number; y: number } {
  const hold = (shift: number, least: number, most: number) => Math.max(least, Math.min(shift, Math.max(least, most)))
  return {
    x: hold(x, room.left - box.left, room.left + room.width - box.left - box.width),
    y: hold(y, room.top - box.top, room.top + room.height - box.top - box.height),
  }
}

interface Drag {
  x: number
  y: number
  /** From the first move past the grip: where the box stands without its shift, the room, the shift it began with. */
  moving: { box: DOMRect; room: DOMRect; x: number; y: number } | null
}

/**
 * Drags an element inside its parent and lets it go into the nearest corner. The parent's `data-corner` places it, by
 * CSS; the drag itself is a `transform` written straight to the element, with `data-moving` on the parent meanwhile.
 * `handle` — the selector of what it is held by; none — all of it.
 */
export function useCornerDrag(on: boolean, corner: Corner, keep: (corner: Corner) => void, handle?: string) {
  const drag = useRef<Drag | null>(null)
  /** The press was a drag: the click the browser may still send is not one. */
  const dragged = useRef(false)
  const letGo = useRef<(() => void) | null>(null)
  useEffect(() => () => letGo.current?.(), [])

  const onPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    dragged.current = false
    if (!on || event.button !== 0 || !event.isPrimary || !(event.target instanceof Element)) return
    if (handle !== undefined && event.target.closest(handle) === null) return
    if (event.target.closest('input, textarea') !== null) return
    drag.current = { x: event.clientX, y: event.clientY, moving: null }
    // On the window: the first move of a quick drag is already outside the element, before the pointer is captured.
    const element = event.currentTarget
    const own = (act: (element: HTMLElement, event: PointerEvent) => void) => (next: PointerEvent) => {
      if (next.pointerId === event.pointerId) act(element, next)
    }
    const listening = new AbortController()
    letGo.current?.()
    letGo.current = () => listening.abort()
    window.addEventListener('pointermove', own(move), { signal: listening.signal })
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
      window.addEventListener(type, own(end), { signal: listening.signal })
    }
  }
  const move = (element: HTMLElement, event: PointerEvent) => {
    const now = drag.current
    const frame = element.parentElement
    if (now === null || frame === null) return
    const x = event.clientX - now.x
    const y = event.clientY - now.y
    if (now.moving === null) {
      if (Math.hypot(x, y) < GRIP) return
      // Taken hold of on its way to a corner, it goes on from where it is.
      const from = element.getBoundingClientRect()
      for (const animation of element.getAnimations?.() ?? []) animation.cancel()
      const box = element.getBoundingClientRect()
      now.moving = { box, room: frame.getBoundingClientRect(), x: from.left - box.left, y: from.top - box.top }
      element.setPointerCapture(event.pointerId)
      frame.dataset.moving = ''
    }
    const { box, room } = now.moving
    const to = shiftWithin(box, room, now.moving.x + x, now.moving.y + y)
    element.style.transform = `translate(${to.x}px, ${to.y}px)`
  }
  const end = (element: HTMLElement, event: PointerEvent) => {
    letGo.current?.()
    const now = drag.current
    drag.current = null
    const frame = element.parentElement
    if (now === null || now.moving === null || frame === null) return
    dragged.current = true
    const from = element.getBoundingClientRect()
    const to = event.type === 'pointerup' ? cornerAt(from, now.moving.room) : corner
    delete frame.dataset.moving
    element.style.removeProperty('transform')
    frame.dataset.corner = to
    glideFrom(element, from)
    if (to !== corner) keep(to)
  }
  const onClickCapture = (event: MouseEvent<HTMLElement>) => {
    // A key's click has no `detail`.
    if (dragged.current && event.detail !== 0) {
      event.preventDefault()
      event.stopPropagation()
    }
    dragged.current = false
  }
  // The browser's own drag of a link would take the pointer.
  const onDragStart = (event: DragEvent<HTMLElement>) => {
    if (drag.current !== null) event.preventDefault()
  }

  return { onPointerDown, onClickCapture, onDragStart }
}

function glideFrom(element: HTMLElement, from: DOMRect): void {
  if (stillMotion()) return
  const to = element.getBoundingClientRect()
  element.animate?.([{ transform: `translate(${from.left - to.left}px, ${from.top - to.top}px)` }, { transform: 'none' }], {
    duration: motionMs(element, '--motion-appear', GLIDE_MS),
    easing: 'ease-out',
  })
}

/**
 * How many of the session's messages the person has seen, after a change: all of them while the chat is on view.
 * `said` — how many there are, `undefined` while a session's feed is being read; `null` — none was read yet, and the first
 * ones are no news. A feed read anew in an open window is another session's: all of it is.
 */
export function seenAfter(seen: number | null, said: number | undefined, hidden: boolean): number | null {
  if (said === undefined) return seen === null ? null : 0
  return seen === null || !hidden ? said : Math.min(seen, said)
}

/** The messages that came while the chat was `hidden`. */
export function useUnseen(said: number | undefined, hidden: boolean): number {
  const seen = useRef<number | null>(null)
  const now = seenAfter(seen.current, said, hidden)
  useLayoutEffect(() => {
    seen.current = now
  })
  return said === undefined || now === null ? 0 : said - now
}
