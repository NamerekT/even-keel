import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'
import type { Move } from '../../../src/projects/folders.js'
import { edgeStep } from '../ui/reorder.js'
import { aimList, aimRows, shifts, type Size } from './railAim.js'

/** How far the mouse goes before a press on a row becomes a drag. */
const START = 5
/** A finger holds a row this long before it lifts, as on the chain's cards; one that moves first scrolls. */
const HOLD_MS = 350
const TOUCH_SLOP = 8
/** How long a row stays on a neighbour's middle before the neighbour is ready to take it into a folder. */
const INTO_MS = 220
/** A tile that was a row a moment ago is carried by its middle. */
const HALF_TILE = 22

/** What is carried: a place of the list, a project of the open folder, or one from under the Quiet or Test fold. */
export type Carried =
  | { kind: 'entry'; index: number; id: string; project: string | null }
  | { kind: 'member'; folder: string; index: number; id: string; project: string }
  | { kind: 'loose'; id: string; project: string }

export interface RailDrag {
  source: Carried
  /** The shape of what is carried: a tile over the folded list, else a row. */
  as: 'row' | 'tile'
  /** The width of a carried row, px. */
  width: number
}

interface Held {
  source: Carried
  element: HTMLElement
  pointer: number
  touch: boolean
  x: number
  y: number
  startX: number
  startY: number
  stop: () => void
  timer: number | undefined
  /** Set once lifted. */
  lifted: Lifted | null
}

interface Lifted {
  box: DOMRect
  grab: { x: number; y: number }
  sizes: Size[]
  rows: Size[]
  zone: 'list' | 'card'
  as: RailDrag['as']
  to: number | null
  into: number | null
  near: number | null
  arm: number | undefined
  frame: number
}

export interface RailDragOptions {
  nav: RefObject<HTMLElement | null>
  list: RefObject<HTMLElement | null>
  folded: boolean
  phone: boolean
  /** What names the places: a change of them under a drag puts it back. */
  signature: string
  /** A place of the list was lifted: an open folder's card goes. */
  onLift: (source: Carried) => void
  /** The drag ended: `move` — what it did, `null` for none; `zone` — where it was let go. */
  onDrop: (move: Move | null, zone: 'list' | 'card', source: Carried) => void
}

const sizesOf = (elements: HTMLElement[]): Size[] => elements.map((each) => ({ top: each.offsetTop, height: each.offsetHeight }))

/**
 * Drags the rail's places (`li[data-at]`), a folder's rows (`[data-in]` of the card or sheet) and the rows under the folds
 * (`li[data-loose]`), by a mouse past `START` or a finger held for `HOLD_MS`. What is carried is drawn by the caller
 * (`drag`, `ghost`); the neighbours move by their own `translate`, so a move draws nothing in React.
 */
export function useRailDrag({ nav, list, folded, phone, signature, onLift, onDrop }: RailDragOptions) {
  const [drag, setDrag] = useState<RailDrag | null>(null)
  const held = useRef<Held | null>(null)
  const ghost = useRef<HTMLElement | null>(null)
  const swallow = useRef(false)
  /** The elements a drag has marked or moved: `settle` puts them back once the list has its new order. */
  const touched = useRef(new Set<HTMLElement>())
  const latest = useRef({ folded, phone, onLift, onDrop })
  latest.current = { folded, phone, onLift, onDrop }

  const places = () => [...(list.current?.querySelectorAll<HTMLElement>('li[data-at]') ?? [])]
  const card = () => nav.current?.querySelector<HTMLElement>('[data-folder-card]') ?? null
  const cardRows = () => [...(card()?.querySelectorAll<HTMLElement>('[data-in]') ?? [])]

  const mark = (element: HTMLElement) => {
    touched.current.add(element)
    return element
  }

  const move = (elements: HTMLElement[], sizes: readonly Size[], from: number | null, to: number | null, carried: number) => {
    shifts(sizes, from, to, carried).forEach((by, at) => {
      const element = elements[at]
      if (element !== undefined) mark(element).style.translate = by === 0 ? '' : `0 ${by}px`
    })
  }

  /** The list's places, and what stands under them for one that comes from outside. */
  const shiftList = (now: Held, lifted: Lifted, to: number | null) => {
    const from = now.source.kind === 'entry' ? now.source.index : null
    const carried = lifted.as === 'tile' ? 2 * HALF_TILE : lifted.box.height
    const elements = places()
    move(elements, lifted.sizes, from, to, carried)
    const box = list.current
    if (from !== null || box === null) return
    const [by = 0] = shifts(lifted.sizes, null, to === null ? null : 0, carried)
    mark(box).style.paddingBottom = by === 0 ? '' : `calc(var(--space-8) + ${by}px)`
    for (const element of box.querySelectorAll<HTMLElement>(':scope > li:not([data-at])')) mark(element).style.translate = by === 0 ? '' : `0 ${by}px`
  }

  /** The project under the carried one is ready to take it in: all stand still, what is carried gets smaller. */
  const ready = (now: Held, lifted: Lifted, into: number | null) => {
    window.clearTimeout(lifted.arm)
    if (into === null) lifted.near = null
    lifted.into = into
    places().forEach((element, at) => mark(element).toggleAttribute('data-into', at === into))
    ghost.current?.toggleAttribute('data-in-ready', into !== null)
    if (into !== null) {
      lifted.to = null
      shiftList(now, lifted, now.source.kind === 'entry' ? now.source.index : null)
    }
  }

  const aimAtCard = (now: Held, lifted: Lifted) => {
    const box = card()?.querySelector<HTMLElement>('[data-folder-rows]')
    if (box === null || box === undefined || now.source.kind !== 'member') return
    ready(now, lifted, null)
    shiftList(now, lifted, null)
    const top = now.y - lifted.grab.y - (box.getBoundingClientRect().top - box.scrollTop)
    lifted.to = aimRows(top, lifted.rows, now.source.index)
    move(cardRows(), lifted.rows, now.source.index, lifted.to, 0)
  }

  const aimAtList = (now: Held, lifted: Lifted) => {
    const box = list.current
    if (box === null) return
    // The folder's other rows close the gap of the one carried out.
    if (now.source.kind === 'member') move(cardRows(), lifted.rows, now.source.index, lifted.rows.length - 1, 0)
    if (lifted.sizes.length === 0) return
    const from = now.source.kind === 'entry' ? now.source.index : null
    const aim = aimList(now.y - (box.getBoundingClientRect().top - box.scrollTop), lifted.sizes, from, now.source.project !== null)
    if (aim.into !== lifted.near) {
      ready(now, lifted, null)
      lifted.near = aim.into
      if (aim.into !== null) lifted.arm = window.setTimeout(() => held.current === now && ready(now, lifted, aim.into), INTO_MS)
    }
    if (aim.into !== null) return
    // A row from under a fold goes into a folder alone: it has no place of its own among the others.
    lifted.to = now.source.kind === 'loose' ? null : aim.to
    shiftList(now, lifted, lifted.to)
  }

  const follow = () => {
    const now = held.current
    const lifted = now?.lifted
    const shown = ghost.current
    if (now === null || now === undefined || lifted === null || lifted === undefined) return
    const { x, y } = now
    const sheet = card()
    if (now.source.kind === 'member' && sheet !== null) {
      const box = ((latest.current.phone && sheet.closest('dialog')) || sheet).getBoundingClientRect()
      if (latest.current.phone) {
        // The sheet goes down once the finger is over its top; a card beside the list stays, to come back into.
        if (lifted.zone === 'card' && y < box.top) {
          lifted.zone = 'list'
          sheet.closest('dialog')?.toggleAttribute('data-away', true)
        }
      } else lifted.zone = x > box.left + 4 && x < box.right + 60 && y > box.top - 30 && y < box.bottom + 30 ? 'card' : 'list'
      const as = lifted.zone === 'list' && latest.current.folded ? 'tile' : 'row'
      if (as !== lifted.as) {
        lifted.as = as
        setDrag((was) => (was === null ? was : { ...was, as }))
      }
    }
    if (shown !== null) {
      const carriedTile = lifted.as === 'tile' && now.source.kind === 'member'
      const fixed = (lifted.zone === 'list' && now.source.kind === 'entry') || latest.current.phone
      const left = carriedTile ? x - HALF_TILE : fixed ? lifted.box.left : x - lifted.grab.x
      const top = carriedTile ? y - HALF_TILE : y - lifted.grab.y
      shown.style.translate = `${left}px ${top}px`
      shown.style.transformOrigin = `${x - left}px ${y - top}px`
    }
    if (lifted.zone === 'card') aimAtCard(now, lifted)
    else aimAtList(now, lifted)
  }

  /** While what is carried is at an edge of the list, the card or the phone's page, it scrolls. */
  const tick = (now: Held, lifted: Lifted, before: number) => {
    lifted.frame = requestAnimationFrame((at) => {
      if (held.current !== now) return
      const page = document.scrollingElement
      // A phone's sheet and page scroll as a whole; beside the rail the card's rows and the list do.
      const rows = latest.current.phone ? card()?.closest('dialog') : card()?.querySelector<HTMLElement>('[data-folder-rows]')
      const box = lifted.zone === 'card' ? rows : latest.current.phone ? page : list.current
      if (box !== null && box !== undefined) {
        const bounds = box === page ? { top: 0, bottom: window.innerHeight } : box.getBoundingClientRect()
        const by = edgeStep(now.y, bounds, at - before)
        const was = box.scrollTop
        if (by !== 0) box.scrollTop += by
        if (box.scrollTop !== was) follow()
      }
      tick(now, lifted, at)
    })
  }

  const lift = (now: Held) => {
    if (held.current !== now || now.lifted !== null) return
    window.clearTimeout(now.timer)
    const element = (now.element.firstElementChild as HTMLElement | null) ?? now.element
    const box = element.getBoundingClientRect()
    if (now.touch) navigator.vibrate?.(10)
    const rows = now.source.kind === 'member' ? sizesOf(cardRows()) : []
    const zone = now.source.kind === 'member' ? 'card' : 'list'
    const as = now.source.kind !== 'member' && latest.current.folded && !latest.current.phone ? 'tile' : 'row'
    now.lifted = { box, grab: { x: now.startX - box.left, y: now.startY - box.top }, sizes: sizesOf(places()), rows, zone, as, to: null, into: null, near: null, arm: undefined, frame: 0 }
    mark(now.element).setAttribute('data-lifted', '')
    document.documentElement.setAttribute('data-rail-drag', '')
    card()?.closest('dialog')?.toggleAttribute('data-holding', true)
    latest.current.onLift(now.source)
    setDrag({ source: now.source, as, width: box.width })
    tick(now, now.lifted, performance.now())
  }

  /** What the drag did, by where it was let go. */
  const moveOf = (now: Held, lifted: Lifted): Move | null => {
    const { source } = now
    if (lifted.zone === 'card') {
      return source.kind === 'member' && lifted.to !== null && lifted.to !== source.index ? { kind: 'inside', folder: source.folder, from: source.index, to: lifted.to } : null
    }
    if (lifted.into !== null) return source.project === null ? null : { kind: 'into', project: source.project, target: lifted.into }
    if (lifted.to === null) return null
    if (source.kind === 'member') return { kind: 'out', project: source.project, to: lifted.to }
    return source.kind === 'entry' && lifted.to !== source.index ? { kind: 'entry', from: source.index, to: lifted.to } : null
  }

  const end = (done: boolean) => {
    const now = held.current
    if (now === null) return
    held.current = null
    now.stop()
    window.clearTimeout(now.timer)
    const { lifted } = now
    if (lifted === null) return
    window.clearTimeout(lifted.arm)
    cancelAnimationFrame(lifted.frame)
    document.documentElement.removeAttribute('data-rail-drag')
    // The click that ends the drag opens nothing.
    swallow.current = true
    setTimeout(() => (swallow.current = false))
    const dropped = done ? moveOf(now, lifted) : null
    // The row glides from where it was carried to its new place (`OrderGlide`), not from where it stood.
    if (dropped?.kind === 'entry' && ghost.current !== null) {
      mark(now.element).style.translate = `0 ${ghost.current.getBoundingClientRect().top - now.element.getBoundingClientRect().top}px`
    }
    setDrag(null)
    latest.current.onDrop(dropped, lifted.zone, now.source)
  }
  const ending = useRef(end)
  ending.current = end

  // The list changed under a drag (another browser's order, a new project): the places it counted are gone.
  useLayoutEffect(() => () => ending.current(false), [signature])

  useEffect(() => {
    const box = nav.current
    if (box === null) return
    // A lifted row holds the page: without this a finger would scroll it and the drag would be cut off.
    const holdTouch = (event: TouchEvent) => held.current?.lifted != null && event.preventDefault()
    const holdMenu = (event: Event) => (held.current?.touch === true || held.current?.lifted != null) && event.preventDefault()
    box.addEventListener('touchmove', holdTouch, { passive: false })
    box.addEventListener('contextmenu', holdMenu)
    return () => {
      box.removeEventListener('touchmove', holdTouch)
      box.removeEventListener('contextmenu', holdMenu)
      ending.current(false)
    }
  }, [nav])

  /** The source of a press: a row of the card, a place of the list or a row under a fold. */
  const sourceAt = (target: Element): { source: Carried; element: HTMLElement } | null => {
    const inside = target.closest<HTMLElement>('[data-in]')
    if (inside !== null) {
      const { folder, project } = inside.dataset
      return { element: inside, source: { kind: 'member', folder: folder!, index: Number(inside.dataset.in), id: project!, project: project! } }
    }
    const place = target.closest<HTMLElement>('li[data-at]')
    if (place !== null) {
      const id = place.dataset.glide!
      return { element: place, source: { kind: 'entry', index: Number(place.dataset.at), id, project: place.dataset.kind === 'folder' ? null : id } }
    }
    const loose = target.closest<HTMLElement>('li[data-loose]')
    if (loose === null) return null
    const project = loose.dataset.glide!
    return { element: loose, source: { kind: 'loose', id: project, project } }
  }

  const onPointerDown = (event: ReactPointerEvent) => {
    if (event.button !== 0 || held.current !== null || !(event.target instanceof Element)) return
    // A link other than the row's own, and a button other than a folder's, keep their press.
    if (event.target.closest('a:not([data-press-key]), button:not([data-folder-key]), input') !== null) return
    const found = sourceAt(event.target)
    if (found === null) return
    const pointer = event.pointerId
    const touch = event.pointerType === 'touch'
    const moved = (next: PointerEvent) => {
      const now = held.current
      if (now === null || next.pointerId !== pointer) return
      now.x = next.clientX
      now.y = next.clientY
      if (now.lifted === null) {
        const far = Math.hypot(now.x - now.startX, now.y - now.startY)
        if (now.touch) {
          if (far > TOUCH_SLOP) end(false)
          return
        }
        if (far < START) return
        lift(now)
      }
      follow()
    }
    const up = (last: PointerEvent) => last.pointerId === pointer && ending.current(true)
    const cancel = () => ending.current(false)
    const key = (pressed: KeyboardEvent) => {
      if (pressed.key !== 'Escape' || (held.current?.lifted ?? null) === null) return
      pressed.preventDefault()
      pressed.stopPropagation()
      ending.current(false)
    }
    window.addEventListener('pointermove', moved)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('blur', cancel)
    window.addEventListener('keydown', key, true)
    const stop = () => {
      window.removeEventListener('pointermove', moved)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('blur', cancel)
      window.removeEventListener('keydown', key, true)
    }
    const now: Held = { ...found, pointer, touch, x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY, stop, timer: undefined, lifted: null }
    held.current = now
    if (touch) now.timer = window.setTimeout(() => lift(now), HOLD_MS)
  }

  const onClickCapture = (event: MouseEvent) => {
    if (!swallow.current) return
    event.preventDefault()
    event.stopPropagation()
  }

  const following = useRef(follow)
  following.current = follow
  /** The ghost takes the top layer, over a phone's sheet too, and stands where what it carries is. */
  const ghostRef = useCallback((element: HTMLElement | null) => {
    ghost.current = element
    if (element === null) return
    element.showPopover?.()
    following.current()
  }, [])

  /** Puts back what a drag has marked and moved; call once the list is drawn in its new order. */
  const settle = () => {
    for (const element of touched.current) {
      element.style.translate = ''
      element.style.paddingBottom = ''
      element.removeAttribute('data-into')
      element.removeAttribute('data-lifted')
    }
    touched.current.clear()
    for (const dialog of nav.current?.querySelectorAll('dialog') ?? []) {
      dialog.removeAttribute('data-away')
      dialog.removeAttribute('data-holding')
    }
  }

  return { drag, ghostRef, onPointerDown, onClickCapture, settle }
}
