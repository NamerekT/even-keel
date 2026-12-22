import { useEffect, useRef, type RefObject } from 'react'
import { motionMs, stillMotion } from './landing.js'

/** How far a finger goes before it pulls the sheet, px: less is a tap, and more is already the browser's own scroll. */
const SLOP = 8
/** The share of its height a sheet is pulled down by to close when let go. */
const FAR = 1 / 3
/** The speed of a flick that closes it from anywhere, px a ms, over the last moments of the pull: a lifting finger slows down. */
const FLICK = 0.35
const FLICK_MS = 100

/** Whether a sheet pulled down `by` px, let go at `speed` px a ms, closes rather than comes back. */
export function letOut(by: number, speed: number, height: number): boolean {
  return by > height * FAR || (by > 0 && speed > FLICK)
}

interface Pull {
  x: number
  y: number
  by: number
  /** Where the finger was and when. */
  path: { y: number; at: number }[]
  pulling: boolean
}

/** The finger's speed down over the last `FLICK_MS` before `now`, 0 when it stood still by then. */
function speedOf(path: Pull['path'], now: number): number {
  const late = path.filter(({ at }) => now - at <= FLICK_MS)
  return late.length < 2 ? 0 : (late.at(-1)!.y - late[0]!.y) / Math.max(1, now - late[0]!.at)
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
  panel.dataset.leaving = ''
  const from = panel.style.transform === '' ? 'none' : panel.style.transform
  const run = panel.animate([{ transform: from }, { transform: to }], { duration: motionMs(panel, '--motion-fast', 150), easing: 'ease-in', fill: 'forwards' })
  run.onfinish = () => gone(run)
}

/**
 * How a `BottomSheet` goes away: the returned `leave` slides it below the screen's edge from wherever it stands and then
 * calls `onClose`, at once with reduced motion. A finger pulls the sheet down by any part of it while it is scrolled to
 * its top: it follows the finger, closes when let go far enough or with a flick, and comes back otherwise. It carries
 * `data-moved` once pulled, so its opening does not play again, and `data-leaving` on the way out.
 */
export function useSheetMotion(ref: RefObject<HTMLElement | null>, onClose: () => void): () => void {
  const leaving = useRef(false)
  const close = useRef(onClose)
  close.current = onClose

  const leave = () => {
    const sheet = ref.current
    if (leaving.current) return
    leaving.current = true
    if (sheet === null) close.current()
    else slideOut(sheet, 'translateY(100%)', () => close.current())
  }

  useEffect(() => {
    const sheet = ref.current
    if (sheet === null) return
    let pull: Pull | null = null
    const onStart = (event: TouchEvent) => {
      const finger = event.touches[0]
      pull = null
      if (leaving.current || event.touches.length !== 1 || finger === undefined || sheet.scrollTop > 0) return
      pull = { x: finger.clientX, y: finger.clientY, by: 0, path: [{ y: finger.clientY, at: event.timeStamp }], pulling: false }
    }
    const onMove = (event: TouchEvent) => {
      const finger = event.touches[0]
      if (pull === null || finger === undefined) return
      const down = finger.clientY - pull.y
      pull.path.push({ y: finger.clientY, at: event.timeStamp })
      if (!pull.pulling) {
        if (Math.abs(finger.clientX - pull.x) > SLOP || down < -SLOP) pull = null
        if (pull === null || down < SLOP || !event.cancelable) return
        pull.pulling = true
        sheet.dataset.moved = ''
      }
      event.preventDefault()
      pull.by = Math.max(0, down - SLOP)
      sheet.style.transform = `translateY(${pull.by}px)`
    }
    const onEnd = (event: TouchEvent) => {
      const done = pull
      pull = null
      if (done === null || !done.pulling) return
      if (event.type === 'touchend' && letOut(done.by, speedOf(done.path, event.timeStamp), sheet.offsetHeight)) {
        leave()
        return
      }
      const from = sheet.style.transform
      sheet.style.transform = ''
      if (!stillMotion() && typeof sheet.animate === 'function') {
        sheet.animate([{ transform: from }, { transform: 'none' }], { duration: motionMs(sheet, '--motion-fast', 150), easing: 'ease-out' })
      }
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
