import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { ChainBlock } from '../state.js'
import { inOrder, pinnedHead, withOrder } from '../ui/chainOrder.js'
import { moveItem } from '../ui/drag.js'
import { stillMotion } from '../ui/landing.js'
import { FAST_MS } from '../ui/motion.js'
import { clampDrop, clampShift, dragOffsets, dropBounds, edgeStep, nearestIndex, relatives, type Bounds, type Box, type Point } from '../ui/reorder.js'
import { GLIDE } from './useRowGlide.js'

const LONG_PRESS_MS = 350
const MOUSE_SLOP = 4
const TOUCH_SLOP = 8
const SETTLE_MS = 200

interface Press {
  pointerId: number
  touch: boolean
  id: string
  start: Point
  timer: number | undefined
}

interface Active {
  pointerId: number
  id: string
  /** Where in the card it is held. */
  grab: Point
  client: Point
}

/** The rows as they lie now, the drag's own shifts not counted. */
interface Layout {
  blocks: ChainBlock[]
  rows: string[]
  boxes: Box[]
  order: string[]
  from: number
  bounds: Bounds
  area: { width: number; height: number }
}

export interface ChainDrag {
  id: string
  target: number
  offsets: Map<string, Point>
  blockers: Set<string>
  dependents: Set<string>
}

/** A card dropped back to its own place glides there from where it was let go. */
export interface Landing {
  id: string
  offset: Point
}

/** The order changed: where every card stood when the dragged one was let go, to glide them into the new layout. */
interface Reflow {
  from: Map<string, Point>
}

interface Options {
  listRef: RefObject<HTMLElement | null>
  blocks: ChainBlock[]
  disabled: boolean
  /** `order` — the open rows in view after the drop, `moved` — the dragged task. */
  onDrop: (order: string[], moved: string) => void
}

/**
 * The drag of a chain row. The rows are measured anew on every step: the page scrolls, new data comes and rows change
 * their height under a held card, and it stays under the pointer through all of it. A card whose task went or was taken
 * meanwhile is let go with no drop, as on Escape.
 */
export function useChainDrag({ listRef, blocks, disabled, onDrop }: Options) {
  const [drag, setDrag] = useState<ChainDrag | null>(null)
  const [landing, setLanding] = useState<Landing | null>(null)
  const [settling, setSettling] = useState(false)
  const [reflow, setReflow] = useState<Reflow | null>(null)
  /** The card let go, while its drop glides; an object, so a second drop of the same card restarts the wait. */
  const [dropped, setDropped] = useState<{ id: string } | null>(null)
  const press = useRef<Press | null>(null)
  const active = useRef<Active | null>(null)
  const swallowClick = useRef(false)
  /** The pointer of a card let go before its button was: the click of its release is no press of the row. */
  const letGo = useRef<number | null>(null)
  /** Until when a drop's own glide plays: a landing waits two frames and settles, a reflow glides at once. */
  const droppedUntil = useRef(0)
  const latest = useRef({ blocks, onDrop })
  latest.current = { blocks, onDrop }
  const refresh = useRef(() => {})

  useEffect(() => {
    if (landing === null) return
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        setLanding(null)
        setSettling(true)
      })
    })
    return () => cancelAnimationFrame(frame)
  }, [landing])

  useEffect(() => {
    if (dropped === null) return
    const timer = setTimeout(() => setDropped(null), SETTLE_MS)
    return () => clearTimeout(timer)
  }, [dropped])

  useEffect(() => {
    if (!settling) return
    const timer = setTimeout(() => setSettling(false), SETTLE_MS)
    return () => clearTimeout(timer)
  }, [settling])

  // A drop into or out of the first places changes card heights, so the new layout is measured rather than predicted.
  // The glide is an animation of its own, so the cards' own transitions of size run beside it.
  useLayoutEffect(() => {
    const list = listRef.current
    if (reflow === null || list === null || stillMotion()) return
    for (const item of itemsOf(list).values()) {
      const from = reflow.from.get(item.dataset.block!)
      if (from === undefined) continue
      for (const animation of item.getAnimations()) if (animation.id === GLIDE) animation.cancel()
      const box = item.getBoundingClientRect()
      const shift = { x: from.x - box.left, y: from.y - box.top }
      if (shift.x === 0 && shift.y === 0) continue
      item.animate([{ translate: `${shift.x}px ${shift.y}px` }, { translate: '0 0' }], { duration: SETTLE_MS, easing: 'ease' }).id = GLIDE
    }
  }, [listRef, reflow])

  useEffect(() => {
    const list = listRef.current
    if (list === null) return
    let scrollFrame = 0
    let shown: ChainDrag | null = null

    const listPoint = (client: Point): Point => {
      const rect = list.getBoundingClientRect()
      return { x: client.x - rect.left, y: client.y - rect.top }
    }

    const measure = (state: Active) => {
      const layout = layoutOf(list, latest.current.blocks, state.id)
      if (layout === null) return null
      const { boxes, rows, order, from, bounds, area } = layout
      const own = boxes[rows.indexOf(state.id)]!
      const point = listPoint(state.client)
      const { x: dx, y: dy } = clampShift(own, area, { x: point.x - state.grab.x - own.left, y: point.y - state.grab.y - own.top })
      const centers = order.map((id) => centerOf(boxes[rows.indexOf(id)]!))
      const center = { x: centers[from]!.x + dx, y: centers[from]!.y + dy }
      return { ...layout, dx, dy, target: clampDrop(bounds, nearestIndex(centers, center), from) }
    }

    const render = (state: Active) => {
      const at = measure(state)
      if (at === null) return
      const preview = withOrder(at.blocks, moveItem(at.order, at.from, at.target)).map((block) => block.id)
      const offsets = dragOffsets(at.boxes, at.rows, preview, state.id, { x: at.dx, y: at.dy })
      const related = relatives(at.rows, blockersOf(at.blocks), state.id)
      const next = { id: state.id, target: at.target, offsets, blockers: new Set(related.blockers), dependents: new Set(related.dependents) }
      if (shown !== null && sameDrag(shown, next)) return
      shown = next
      setDrag(next)
    }

    let scrolledAt = 0
    let rest = 0
    const edgeScroll = (now: number) => {
      scrollFrame = 0
      const state = active.current
      if (state === null) return
      const top = document.querySelector('.header')?.getBoundingClientRect().bottom ?? 0
      const step = edgeStep(state.client.y, { top: Math.max(0, top), bottom: window.innerHeight }, now - scrolledAt)
      scrolledAt = now
      if (step === 0) return
      // The browser drops a part of a pixel, and a slow scroll is made of them.
      rest += step
      const whole = Math.trunc(rest)
      rest -= whole
      window.scrollBy(0, whole)
      render(state)
      scrollFrame = requestAnimationFrame(edgeScroll)
    }

    const begin = (current: Press, client: Point) => {
      press.current = null
      const layout = layoutOf(list, latest.current.blocks, current.id)
      if (layout === null) return
      const own = layout.boxes[layout.rows.indexOf(current.id)]!
      const start = listPoint(current.start)
      const state: Active = {
        pointerId: current.pointerId,
        id: current.id,
        grab: { x: start.x - own.left, y: start.y - own.top },
        client,
      }
      active.current = state
      if (current.touch) navigator.vibrate?.(10)
      render(state)
    }

    const finish = (commit: boolean) => {
      const state = active.current
      active.current = null
      shown = null
      cancelAnimationFrame(scrollFrame)
      scrollFrame = 0
      if (state === null) return
      const at = measure(state)
      setDrag(null)
      if (at === null) return
      const to = commit ? at.target : at.from
      setDropped({ id: state.id })
      droppedUntil.current = performance.now() + 2 * SETTLE_MS
      if (to === at.from) setLanding({ id: state.id, offset: { x: at.dx, y: at.dy } })
      else setReflow({ from: positions(list) })
      if (to !== at.from) latest.current.onDrop(moveItem(at.order, at.from, to), state.id)
    }

    /** Lets the held card go back with no drop, its button still down. */
    const cancel = () => {
      letGo.current = active.current?.pointerId ?? null
      finish(false)
    }

    refresh.current = () => {
      const state = active.current
      if (state === null) return
      const block = latest.current.blocks.find((each) => each.id === state.id)
      if (block === undefined || !reorderable(block)) cancel()
      else render(state)
    }

    const cancelPress = () => {
      if (press.current !== null) clearTimeout(press.current.timer)
      press.current = null
    }

    const onMove = (event: PointerEvent) => {
      const client = { x: event.clientX, y: event.clientY }
      const state = active.current
      if (state !== null) {
        if (event.pointerId !== state.pointerId) return
        state.client = client
        render(state)
        if (scrollFrame === 0) {
          scrolledAt = performance.now()
          scrollFrame = requestAnimationFrame(edgeScroll)
        }
        return
      }
      const current = press.current
      if (current === null || event.pointerId !== current.pointerId) return
      const distance = Math.hypot(client.x - current.start.x, client.y - current.start.y)
      if (current.touch) {
        if (distance > TOUCH_SLOP) cancelPress()
      } else if (distance > MOUSE_SLOP) begin(current, client)
    }

    const release = (commit: boolean) => (event: PointerEvent) => {
      const held = active.current?.pointerId === event.pointerId
      if (held || letGo.current === event.pointerId) {
        letGo.current = null
        swallowClick.current = true
        setTimeout(() => (swallowClick.current = false))
      }
      if (held) finish(commit)
      else if (press.current?.pointerId === event.pointerId) cancelPress()
    }
    const onUp = release(true)
    const onCancel = release(false)

    // Escape lets the card go and does nothing else: the panel it would close stays.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || active.current === null) return
      event.preventDefault()
      event.stopImmediatePropagation()
      cancel()
    }

    const onScroll = () => active.current !== null && render(active.current)

    const holdTouch = (event: TouchEvent) => {
      if (active.current !== null || letGo.current !== null) event.preventDefault()
    }

    const holdMenu = (event: Event) => {
      if (active.current !== null || press.current?.touch) event.preventDefault()
    }

    const onClick = (event: MouseEvent) => {
      if (!swallowClick.current) return
      swallowClick.current = false
      event.preventDefault()
      event.stopPropagation()
    }

    const onDown = (event: PointerEvent) => {
      const item = (event.target as HTMLElement).closest<HTMLElement>('[data-movable]')
      letGo.current = null
      if (item === null || active.current !== null) return
      const touch = event.pointerType === 'touch'
      if (!touch && event.button !== 0) return
      if (!touch) event.preventDefault()
      cancelPress()
      const current: Press = {
        pointerId: event.pointerId,
        touch,
        id: item.dataset.block!,
        start: { x: event.clientX, y: event.clientY },
        timer: undefined,
      }
      if (touch) current.timer = window.setTimeout(() => press.current === current && begin(current, current.start), LONG_PRESS_MS)
      press.current = current
    }

    // Rows that grow or fold under the held card, frame by frame.
    const observer = new ResizeObserver(() => refresh.current())
    observer.observe(list)
    list.addEventListener('pointerdown', onDown)
    list.addEventListener('touchmove', holdTouch, { passive: false })
    list.addEventListener('contextmenu', holdMenu)
    list.addEventListener('click', onClick, true)
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      cancelPress()
      cancelAnimationFrame(scrollFrame)
      active.current = null
      refresh.current = () => {}
      observer.disconnect()
      list.removeEventListener('pointerdown', onDown)
      list.removeEventListener('touchmove', holdTouch)
      list.removeEventListener('contextmenu', holdMenu)
      list.removeEventListener('click', onClick, true)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('scroll', onScroll)
    }
  }, [listRef])

  // Not a CSS animation: that one plays again when new data moves the held card's element in the list.
  const lifted = drag?.id
  useLayoutEffect(() => {
    if (lifted === undefined || stillMotion()) return
    const card = listRef.current?.querySelector<HTMLElement>('.block--dragged')
    card?.animate([{ scale: 1, boxShadow: '0 0 0 transparent', offset: 0 }], { duration: FAST_MS, easing: 'ease-out' })
  }, [listRef, lifted])

  // New data under a held card: its shift and the others' are of the new layout before it is painted.
  useLayoutEffect(() => refresh.current())

  const movable = (block: ChainBlock) => !disabled && reorderable(block)
  /** A drop still glides: the rows are the drag's own (BTN-1612). */
  const held = () => performance.now() < droppedUntil.current
  /** The card in hand: the pointer alone moves it. */
  const carried = () => active.current?.id ?? null
  /**
   * Runs `run` once the drop's own glide is over: a refused drop's rows put back then glide home as any reorder
   * (`useRowGlide`, BTN-1644), where an answer inside the glide would have jumped them back.
   */
  const afterDrop = (run: () => void) => {
    const left = droppedUntil.current - performance.now()
    if (left <= 0) run()
    else setTimeout(run, Math.ceil(left))
  }

  return { drag, landing, settling, dropped: dropped?.id ?? null, movable, held, carried, afterDrop }
}

/**
 * Movable apart from a command in flight: the drag hint keys off this so it does not blink out on every drop. The task a
 * running fix interrupted stays under the fix, as the current one stays first.
 */
export function reorderable(block: ChainBlock): boolean {
  return inOrder(block) && !block.current && !block.interrupted
}

function itemsOf(list: HTMLElement): Map<string, HTMLElement> {
  return new Map([...list.querySelectorAll<HTMLElement>('[data-block]')].map((item) => [item.dataset.block!, item]))
}

/** `null` — the task is not in the order, or the rows on the page are not those of `blocks` yet. */
function layoutOf(list: HTMLElement, blocks: ChainBlock[], id: string): Layout | null {
  const open = blocks.filter(inOrder)
  const order = open.map((block) => block.id)
  const from = order.indexOf(id)
  const items = itemsOf(list)
  if (from < 0 || blocks.some((block) => !items.has(block.id))) return null
  return {
    blocks,
    rows: blocks.map((block) => block.id),
    boxes: blocks.map((block) => {
      const item = items.get(block.id)!
      return { left: item.offsetLeft, top: item.offsetTop, width: item.offsetWidth, height: item.offsetHeight }
    }),
    order,
    from,
    bounds: dropBounds(order, new Map(open.map((block) => [block.id, block.after])), from, pinnedHead(open, from)),
    area: { width: list.offsetWidth, height: list.offsetHeight },
  }
}

function centerOf(box: Box): Point {
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
}

function sameDrag(a: ChainDrag, b: ChainDrag): boolean {
  const samePoint = (id: string, point: Point) => a.offsets.get(id)?.x === point.x && a.offsets.get(id)?.y === point.y
  const sameSet = (x: Set<string>, y: Set<string>) => x.size === y.size && [...x].every((id) => y.has(id))
  return (
    a.id === b.id &&
    a.target === b.target &&
    a.offsets.size === b.offsets.size &&
    [...b.offsets].every(([id, point]) => samePoint(id, point)) &&
    sameSet(a.blockers, b.blockers) &&
    sameSet(a.dependents, b.dependents)
  )
}

function positions(list: HTMLElement): Map<string, Point> {
  return new Map(
    [...itemsOf(list)].map(([id, item]) => {
      const box = item.getBoundingClientRect()
      return [id, { x: box.left, y: box.top }]
    }),
  )
}

function blockersOf(blocks: ChainBlock[]): Map<string, string[]> {
  return new Map(blocks.map((block) => [block.id, block.blockedBy]))
}
