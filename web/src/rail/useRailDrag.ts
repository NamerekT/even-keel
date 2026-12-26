import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'
import { dropIndex } from '../ui/drag.js'
import { edgeStep } from '../ui/reorder.js'

/** How far the mouse goes before a press on a row becomes a drag. */
const START = 5

export interface RailDrag {
  id: string
  from: number
  to: number
  /** The height of a row with the gap after it, px. */
  step: number
}

interface Held {
  id: string
  from: number
  startY: number
  y: number
  scroll: number
  /** The middles of the rows as they stood, by the list's own top. */
  mids: number[]
  drag: RailDrag | null
  frame: number
  stop: () => void
}

/**
 * Drags a row of the main part (`li[data-main]`, its id in `data-glide`) by the mouse, held at any point but its own
 * controls. The row follows `--drag` of the list, so a move of the mouse draws nothing in React: only a new place does.
 */
export function useRailDrag(list: RefObject<HTMLElement | null>, ids: readonly string[], onDrop: (from: number, to: number) => void) {
  const [drag, setDrag] = useState<RailDrag | null>(null)
  const held = useRef<Held | null>(null)
  const swallow = useRef(false)
  const drop = useRef(onDrop)
  drop.current = onDrop

  const end = (dropped: boolean) => {
    const now = held.current
    if (now === null) return
    held.current = null
    now.stop()
    cancelAnimationFrame(now.frame)
    if (now.drag === null) return
    // The click that ends the drag opens nothing.
    swallow.current = true
    setTimeout(() => (swallow.current = false))
    setDrag(null)
    if (dropped) drop.current(now.drag.from, now.drag.to)
  }

  // The list changed under a drag (another browser's order, a new project): the places it counted are gone.
  const order = ids.join(' ')
  useLayoutEffect(() => () => end(false), [order])
  useEffect(() => () => end(false), [])

  const follow = () => {
    const now = held.current
    const box = list.current
    if (now === null || box === null) return
    if (now.drag === null) {
      if (Math.abs(now.y - now.startY) < START) return
      const rows = [...box.querySelectorAll<HTMLElement>('li[data-main]')]
      now.mids = rows.map((row) => row.offsetTop + row.offsetHeight / 2)
      const step = rows.length > 1 ? now.mids[1]! - now.mids[0]! : 0
      now.drag = { id: now.id, from: now.from, to: now.from, step }
      setDrag(now.drag)
      tick(now, performance.now())
    }
    const mid = now.mids[now.from]!
    const center = Math.min(now.mids.at(-1)!, Math.max(now.mids[0]!, mid + now.y - now.startY + box.scrollTop - now.scroll))
    box.style.setProperty('--drag', `${center - mid}px`)
    const to = dropIndex(now.mids, center)
    if (to === now.drag.to) return
    now.drag = { ...now.drag, to }
    setDrag(now.drag)
  }

  /** While the row is held at an edge of the list, the list scrolls. */
  const tick = (now: Held, before: number) => {
    now.frame = requestAnimationFrame((at) => {
      const box = list.current
      if (held.current !== now || box === null) return
      const { top, bottom } = box.getBoundingClientRect()
      const by = edgeStep(now.y, { top, bottom }, at - before)
      if (by !== 0) {
        box.scrollTop += by
        follow()
      }
      tick(now, at)
    })
  }

  const onPointerDown = (event: ReactPointerEvent) => {
    if (event.button !== 0 || event.pointerType === 'touch' || held.current !== null || !(event.target instanceof Element)) return
    const row = event.target.closest<HTMLElement>('li[data-main]')
    if (row === null || event.target.closest('a:not([data-press-key]), button') !== null) return
    const id = row.dataset.glide!
    const from = ids.indexOf(id)
    if (from < 0) return
    const pointer = event.pointerId
    const move = (moved: PointerEvent) => {
      if (moved.pointerId !== pointer || held.current === null) return
      held.current.y = moved.clientY
      follow()
    }
    const up = (last: PointerEvent) => last.pointerId === pointer && end(true)
    const cancel = () => end(false)
    const key = (pressed: KeyboardEvent) => {
      if (pressed.key !== 'Escape' || (held.current?.drag ?? null) === null) return
      pressed.preventDefault()
      pressed.stopPropagation()
      end(false)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('blur', cancel)
    window.addEventListener('keydown', key, true)
    const stop = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('blur', cancel)
      window.removeEventListener('keydown', key, true)
    }
    held.current = { id, from, startY: event.clientY, y: event.clientY, scroll: list.current?.scrollTop ?? 0, mids: [], drag: null, frame: 0, stop }
  }

  const onClickCapture = (event: MouseEvent) => {
    if (!swallow.current) return
    event.preventDefault()
    event.stopPropagation()
  }

  return { drag, onPointerDown, onClickCapture }
}
