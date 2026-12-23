import { useEffect, useRef, type RefObject } from 'react'
import { motionMs, stillMotion } from './landing.js'

/** How far a finger goes before it pulls a sheet or a toast, px: less is a tap, and more is already the browser's own scroll. */
export const SLOP = 8
/** The share of its size along the pull a panel is pulled by to close when let go. */
const FAR = 1 / 3
/** The speed of a flick that closes it from anywhere, px a ms, over the last moments of the pull: a lifting finger slows down. */
const FLICK = 0.35
const FLICK_MS = 100

/** Whether a panel pulled `by` px out of its `size`, let go at `speed` px a ms the same way, closes rather than comes back. */
export function letOut(by: number, speed: number, size: number): boolean {
  return by > size * FAR || (by > 0 && speed > FLICK)
}

/** The length of the paused fade a finger moves along, ms: any would do. */
const FADE = 1000

/** How dim the page behind is now: less than whole while the sheet still opens. */
function shadeOf(sheet: HTMLElement): number {
  const { opacity } = getComputedStyle(sheet, '::backdrop')
  return opacity === '' ? 1 : Number(opacity)
}

/**
 * The dimmed page behind a pulled sheet. `follow` takes the share of its height the sheet is down by, 1 being off the
 * screen; `settle` lets the dimming go from there to whole or to none along with the sheet let go.
 *
 * A paused animation and no variable in the stylesheet (BTN-2241): an inherited one restyles the whole sheet at each
 * move, and WebKit does not pass a change of one that is not inherited on to `::backdrop`.
 */
function backdropShade(sheet: HTMLElement) {
  let held: Animation | null = null
  let share = 0
  const fade = (from: number, to: number, timing: KeyframeAnimationOptions) =>
    sheet.animate([{ opacity: from }, { opacity: to }], { ...timing, pseudoElement: '::backdrop' })
  return {
    follow(down: number) {
      if (typeof sheet.animate !== 'function') return
      share = Math.min(1, down)
      if (held === null) {
        held = fade(1, 0, { duration: FADE, fill: 'both' })
        held.pause()
      }
      held.currentTime = share * FADE
    },
    settle(to: 'whole' | 'none') {
      if (typeof sheet.animate !== 'function' || (held === null && to === 'whole')) return
      const duration = motionMs(sheet, '--motion-fast', 150)
      if (to === 'none') fade(held === null ? shadeOf(sheet) : 1 - share, 0, { duration, easing: 'ease-in', fill: 'forwards' })
      else if (!stillMotion()) fade(1 - share, 1, { duration, easing: 'ease-out' })
      held?.cancel()
      held = null
    },
  }
}

/** Where the finger was along the pull, px, and when, ms. */
export type FingerPath = { place: number; at: number }[]

interface Pull {
  x: number
  y: number
  by: number
  /** The sheet's height as the pull began, px. */
  height: number
  path: FingerPath
  pulling: boolean
}

/** The finger's speed along the pull over the last `FLICK_MS` before `now`, 0 when it stood still by then. */
export function speedOf(path: FingerPath, now: number): number {
  const late = path.filter(({ at }) => now - at <= FLICK_MS)
  return late.length < 2 ? 0 : (late.at(-1)!.place - late[0]!.place) / Math.max(1, now - late[0]!.at)
}

/**
 * Slides a panel off the screen to `to` from wherever it stands, then calls `gone`; at once with reduced motion. It
 * carries `data-leaving` meanwhile. The slide holds the panel off the screen until the element goes or it is cancelled.
 */
export function slideOut(panel: HTMLElement, to: string, gone: (run?: Animation) => void): void {
  if (stillMotion() || typeof panel.animate !== 'function') {
    gone()
    return
  }
  // A panel still opening stands where its animation has it, not where it will end.
  const from = panel.style.transform || getComputedStyle(panel).transform || 'none'
  panel.dataset.leaving = ''
  const run = panel.animate([{ transform: from }, { transform: to }], { duration: motionMs(panel, '--motion-fast', 150), easing: 'ease-in', fill: 'forwards' })
  run.onfinish = () => gone(run)
}

/** Whether the sheet, or a list inside it under the finger, is scrolled down: the finger then scrolls that back up first. */
function scrolledDown(target: EventTarget | null, sheet: HTMLElement): boolean {
  let each = target instanceof Element ? target : sheet
  while (each !== sheet && each.scrollTop <= 0) each = each.parentElement ?? sheet
  return each.scrollTop > 0
}

/**
 * How a `BottomSheet` goes away: the returned `leave` slides it below the screen's edge from wherever it stands and then
 * calls `onClose`, at once with reduced motion. A finger pulls the sheet down by any part of it while what is under the
 * finger is scrolled to its top: it follows the finger, closes when let go far enough or with a flick, and comes back
 * otherwise, or once a second finger touches it. The dimmed page behind follows too, the lighter the lower the sheet. The sheet carries `data-moved` once
 * pulled, so its opening does not play again, and `data-leaving` on the way out.
 */
export function useSheetMotion(ref: RefObject<HTMLElement | null>, onClose: () => void): () => void {
  const leaving = useRef(false)
  const close = useRef(onClose)
  close.current = onClose
  const shade = useRef<ReturnType<typeof backdropShade> | null>(null)

  const leave = () => {
    const sheet = ref.current
    if (leaving.current) return
    leaving.current = true
    if (!stillMotion()) shade.current?.settle('none')
    if (sheet === null) close.current()
    else slideOut(sheet, 'translateY(100%)', () => close.current())
  }

  useEffect(() => {
    const sheet = ref.current
    if (sheet === null) return
    let pull: Pull | null = null
    const dimmed = (shade.current = backdropShade(sheet))
    const putBack = () => {
      const from = sheet.style.transform
      sheet.style.transform = ''
      dimmed.settle('whole')
      if (!stillMotion() && typeof sheet.animate === 'function') {
        sheet.animate([{ transform: from }, { transform: 'none' }], { duration: motionMs(sheet, '--motion-fast', 150), easing: 'ease-out' })
      }
    }
    const onStart = (event: TouchEvent) => {
      const finger = event.touches[0]
      // A second finger mid-pull ends it.
      if (!leaving.current && pull?.pulling === true) putBack()
      pull = null
      if (leaving.current || event.touches.length !== 1 || finger === undefined || scrolledDown(event.target, sheet)) return
      pull = { x: finger.clientX, y: finger.clientY, by: 0, height: 0, path: [{ place: finger.clientY, at: event.timeStamp }], pulling: false }
    }
    const onMove = (event: TouchEvent) => {
      const finger = event.touches[0]
      if (leaving.current || pull === null || finger === undefined) return
      const down = finger.clientY - pull.y
      pull.path.push({ place: finger.clientY, at: event.timeStamp })
      if (!pull.pulling) {
        if (Math.abs(finger.clientX - pull.x) > SLOP || down < -SLOP) pull = null
        if (pull === null || down < SLOP || !event.cancelable) return
        pull.pulling = true
        pull.height = sheet.offsetHeight
        sheet.dataset.moved = ''
      }
      event.preventDefault()
      pull.by = Math.max(0, down - SLOP)
      sheet.style.transform = `translateY(${pull.by}px)`
      dimmed.follow(pull.by / Math.max(1, pull.height))
    }
    const onEnd = (event: TouchEvent) => {
      const done = pull
      pull = null
      if (leaving.current || done === null || !done.pulling) return
      if (event.type === 'touchend' && letOut(done.by, speedOf(done.path, event.timeStamp), done.height)) {
        leave()
      } else putBack()
    }
    sheet.addEventListener('touchstart', onStart, { passive: true })
    // Not passive: a pull must not scroll or refresh the page under it.
    sheet.addEventListener('touchmove', onMove, { passive: false })
    sheet.addEventListener('touchend', onEnd)
    sheet.addEventListener('touchcancel', onEnd)
    return () => {
      sheet.removeEventListener('touchstart', onStart)
      sheet.removeEventListener('touchmove', onMove)
      sheet.removeEventListener('touchend', onEnd)
      sheet.removeEventListener('touchcancel', onEnd)
    }
  }, [])

  return leave
}
