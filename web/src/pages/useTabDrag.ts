import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { dragShift, dropIndex } from '../ui/drag.js'
import { stillMotion } from '../ui/landing.js'
import { FAST_MS } from '../ui/motion.js'
import { clampShift, edgeStep } from '../ui/reorder.js'

/** A press of a mouse that strayed no further sideways, px, stays a press. */
const MOUSE_SLOP = 4
/** A finger that strays further before `HOLD_MS` scrolls the strip. */
const TOUCH_SLOP = 8
const HOLD_MS = 350
/** The strip is short on a phone: a narrow edge leaves room to drop a tab beside it without a scroll. */
const EDGE = 32

const TAB = '[data-tab]'
/** A tab's own parts that are not taken hold of. */
const OWN = '.panel-tab__close, .panel-tab__field'

interface Press {
  pointerId: number
  touch: boolean
  tab: HTMLElement
  start: { x: number; y: number }
  timer: number | undefined
}

interface Held {
  pointerId: number
  id: string
  /** Where in the tab it is held, px from its left edge. */
  grab: number
  startX: number
  x: number
}

export interface TabShifts {
  /** `tabId` of the held tab. */
  id: string
  /** How far each tab stands from its own place, px, by `tabId`. */
  by: Map<string, number>
}

/** What the next render brings the strip from: where each tab stood, and who had the focus. */
interface Landing {
  from: Map<string, number>
  focus: HTMLElement | null
  /** A tab moved by the keyboard, to be brought into view. */
  reveal: string | null
}

interface Options {
  stripRef: RefObject<HTMLElement | null>
  /** The tabs of the strip in their order, each a `[data-tab]` element of it. */
  ids: readonly string[]
  onMove: (id: string, to: number) => void
  reveal: (id: string) => void
}

/**
 * The tabs of a strip reordered sideways (BTN-2720): a mouse drags one once it strayed a few pixels, a finger after a
 * hold, the keyboard moves it a place (`nudge`). The held tab follows the pointer within the strip, the others make room,
 * the strip scrolls under a tab held at its edge, Escape puts it back. The click that ends a drag picks nothing.
 */
export function useTabDrag({ stripRef, ids, onMove, reveal }: Options) {
  const [drag, setDrag] = useState<TabShifts | null>(null)
  const latest = useRef({ onMove, reveal })
  latest.current = { onMove, reveal }
  const landing = useRef<Landing | null>(null)
  const refresh = useRef(() => {})

  const land = (strip: HTMLElement, shown: string | null = null) => {
    const focused = document.activeElement as HTMLElement | null
    landing.current = { from: placesOf(strip), focus: strip.contains(focused) ? focused : null, reveal: shown }
  }

  useLayoutEffect(() => {
    const was = landing.current
    const strip = stripRef.current
    if (was === null || strip === null) return
    landing.current = null
    // A node the order moves loses the focus.
    if (was.focus?.isConnected && document.activeElement !== was.focus) was.focus.focus({ preventScroll: true })
    if (was.reveal !== null) latest.current.reveal(was.reveal)
    if (stillMotion()) return
    const places = placesOf(strip)
    for (const tab of tabsOf(strip)) {
      const id = tab.dataset.tab!
      const shift = (was.from.get(id) ?? places.get(id)!) - places.get(id)!
      if (Math.abs(shift) >= 1) tab.animate?.([{ translate: `${shift}px`, zIndex: 1 }, { translate: '0px', zIndex: 1 }], { duration: FAST_MS, easing: 'ease' })
    }
  })

  useEffect(() => {
    const strip = stripRef.current
    if (strip === null) return
    let press: Press | null = null
    let held: Held | null = null
    let to = 0
    let frame = 0
    let swallow = false
    /** The pointer of a tab let go before its button was: the click of its release is no press. */
    let letGo: number | null = null

    const contentX = (x: number) => x - strip.getBoundingClientRect().left + strip.scrollLeft

    const render = () => {
      if (held === null) return
      const tabs = tabsOf(strip)
      const from = tabs.findIndex((tab) => tab.dataset.tab === held!.id)
      if (from < 0) return cancel()
      const boxes = tabs.map((tab) => ({ left: tab.offsetLeft, top: 0, width: tab.offsetWidth, height: 0 }))
      const own = boxes[from]!
      const last = boxes.at(-1)!
      const dx = clampShift(own, { width: last.left + last.width, height: 0 }, { x: contentX(held.x) - held.grab - own.left, y: 0 }).x
      const mids = boxes.map((box) => box.left + box.width / 2)
      to = dropIndex(mids, mids[from]! + dx)
      const step = boxes.length > 1 ? boxes[1]!.left - boxes[0]!.left : own.width
      setDrag({ id: held.id, by: new Map(tabs.map((tab, index) => [tab.dataset.tab!, index === from ? dx : dragShift(index, from, to, step)])) })
    }

    let scrolledAt = 0
    let rest = 0
    const edgeScroll = (now: number) => {
      if (held === null) return
      const box = strip.getBoundingClientRect()
      const step = edgeStep(held.x, { top: box.left, bottom: box.right }, now - scrolledAt, EDGE)
      scrolledAt = now
      // A tab taken by the edge and dragged away from it does not scroll towards it.
      if (step !== 0 && Math.sign(step) === Math.sign(held.x - held.startX)) {
        // The browser drops a part of a pixel, and a slow scroll is made of them.
        rest += step
        const whole = Math.trunc(rest)
        rest -= whole
        strip.scrollLeft += whole
      }
      frame = requestAnimationFrame(edgeScroll)
    }

    const cancelPress = () => {
      if (press !== null) clearTimeout(press.timer)
      press = null
    }

    const begin = (current: Press, x: number) => {
      cancelPress()
      const { tab, pointerId, start } = current
      if (!tab.isConnected) return
      held = { pointerId, id: tab.dataset.tab!, grab: contentX(start.x) - tab.offsetLeft, startX: start.x, x }
      // A page in the tab under the strip would take the pointer.
      tab.setPointerCapture(pointerId)
      if (current.touch) navigator.vibrate?.(10)
      scrolledAt = performance.now()
      rest = 0
      frame = requestAnimationFrame(edgeScroll)
      render()
    }

    const finish = (commit: boolean) => {
      const was = held
      if (was === null) return
      const from = tabsOf(strip).findIndex((tab) => tab.dataset.tab === was.id)
      held = null
      cancelAnimationFrame(frame)
      land(strip)
      setDrag(null)
      if (commit && from >= 0 && to !== from) latest.current.onMove(was.id, to)
    }

    /** Puts the held tab back, its button still down. */
    const cancel = () => {
      cancelPress()
      letGo = held?.pointerId ?? letGo
      finish(false)
    }

    const onDown = (event: PointerEvent) => {
      letGo = null
      const target = event.target as Element
      const tab = target.closest<HTMLElement>(TAB)
      if (held !== null || tab === null || !event.isPrimary || event.button !== 0 || target.closest(OWN) !== null) return
      cancelPress()
      const current: Press = { pointerId: event.pointerId, touch: event.pointerType === 'touch', tab, start: { x: event.clientX, y: event.clientY }, timer: undefined }
      if (current.touch) current.timer = window.setTimeout(() => press === current && begin(current, current.start.x), HOLD_MS)
      press = current
    }

    const onMove = (event: PointerEvent) => {
      if (held !== null) {
        if (event.pointerId !== held.pointerId) return
        // Let go where the page could not hear it.
        if (event.buttons === 0) return finish(false)
        held.x = event.clientX
        return render()
      }
      const current = press
      if (current === null || event.pointerId !== current.pointerId) return
      if (current.touch) {
        if (Math.hypot(event.clientX - current.start.x, event.clientY - current.start.y) > TOUCH_SLOP) cancelPress()
      } else if (event.buttons === 0) {
        cancelPress()
      } else if (Math.abs(event.clientX - current.start.x) > MOUSE_SLOP) {
        begin(current, event.clientX)
      }
    }

    const release = (commit: boolean) => (event: PointerEvent) => {
      const mine = held?.pointerId === event.pointerId
      if (mine || letGo === event.pointerId) {
        letGo = null
        swallow = true
        setTimeout(() => (swallow = false))
      }
      if (mine) finish(commit)
      else if (press?.pointerId === event.pointerId) cancelPress()
    }
    const onUp = release(true)
    const onCancel = release(false)

    // Escape puts the tab back and does nothing else.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || held === null) return
      event.preventDefault()
      event.stopImmediatePropagation()
      cancel()
    }
    const onClick = (event: MouseEvent) => {
      if (!swallow) return
      swallow = false
      event.preventDefault()
      event.stopPropagation()
    }
    const holdTouch = (event: TouchEvent) => {
      if (held !== null || letGo !== null) event.preventDefault()
    }
    const holdMenu = (event: Event) => {
      if (held !== null || press?.touch) event.preventDefault()
    }

    refresh.current = render
    strip.addEventListener('pointerdown', onDown)
    strip.addEventListener('scroll', render)
    strip.addEventListener('click', onClick, true)
    strip.addEventListener('touchmove', holdTouch, { passive: false })
    strip.addEventListener('contextmenu', holdMenu)
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('blur', cancel)
    return () => {
      cancelPress()
      cancelAnimationFrame(frame)
      held = null
      refresh.current = () => {}
      strip.removeEventListener('pointerdown', onDown)
      strip.removeEventListener('scroll', render)
      strip.removeEventListener('click', onClick, true)
      strip.removeEventListener('touchmove', holdTouch)
      strip.removeEventListener('contextmenu', holdMenu)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('blur', cancel)
    }
  }, [stripRef])

  // A tab that came or went under a held one: the places are others now.
  const order = ids.join('\n')
  useLayoutEffect(() => refresh.current(), [order])

  /** Moves a tab one place to the side `by` points to; at the end of the strip it stays. */
  const nudge = (id: string, by: -1 | 1) => {
    const to = ids.indexOf(id) + by
    const strip = stripRef.current
    if (strip === null || to < 0 || to >= ids.length) return
    land(strip, id)
    onMove(id, to)
  }

  return { drag, nudge }
}

const tabsOf = (strip: HTMLElement): HTMLElement[] => [...strip.querySelectorAll<HTMLElement>(TAB)]

/** Where each tab is seen in the strip's content, its glide and a drag's shift counted. */
function placesOf(strip: HTMLElement): Map<string, number> {
  const start = strip.getBoundingClientRect().left - strip.scrollLeft
  return new Map(tabsOf(strip).map((tab) => [tab.dataset.tab!, tab.getBoundingClientRect().left - start]))
}
