import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { motionMs, stillMotion } from './landing.js'
import { letOut, SLOP, speedOf, type FingerPath } from './sheetMotion.js'

/** The strip at each side of the screen, px, where a swipe belongs to the phone: Safari's and Android's "Back". */
const EDGE = 24

interface Swipe {
  x: number
  y: number
  /** How far the toast stands from its place, px: below zero to the left. */
  by: number
  /** The finger's place, px, at which the toast would stand in its own. */
  zero: number
  /** The toast's width as the swipe began, px. */
  width: number
  path: FingerPath
  swiping: boolean
}

const shift = (by: number) => `translateX(${by}px)`

/**
 * A finger swipes a toast away to either side (BTN-2248): the toast goes with it and fades, and let go far enough or
 * with a flick it slides out and `onClose` is called, by the rules of a bottom sheet (`letOut`); otherwise it comes back.
 * Without `onClose` nothing is followed. Up and down the finger scrolls the page, as `touch-action` in `toast.css` says.
 */
export function useToastSwipe(ref: RefObject<HTMLElement | null>, onClose: (() => void) | undefined): void {
  const close = useRef(onClose)
  close.current = onClose
  /** Set once the toast is swiped away: puts it back in its place. */
  const putBack = useRef<(() => void) | null>(null)
  const swipeable = onClose !== undefined

  // Its owner may show it anew while its slot still shuts, as when the server did not take the close.
  useLayoutEffect(() => {
    if (putBack.current === null || ref.current?.closest('[inert]') !== null) return
    putBack.current()
    putBack.current = null
  })

  useEffect(() => {
    const toast = ref.current
    if (toast === null || !swipeable) return
    let swipe: Swipe | null = null
    let leaving = false
    let back: { run: Animation; from: number } | null = null

    const animated = () => !stillMotion() && typeof toast.animate === 'function'
    const slide = (to: { transform: string; opacity: number }, fill: FillMode) =>
      toast.animate([{ transform: toast.style.transform, opacity: Number(toast.style.opacity) }, to], {
        duration: motionMs(toast, '--motion-fast', 150),
        easing: 'ease-out',
        fill,
      })
    const stand = () => {
      toast.style.transform = ''
      toast.style.opacity = ''
    }
    /** Ends the way back and says how far from its place it had left the toast, px. */
    const caught = () => {
      if (back === null) return 0
      const { run, from } = back
      back = null
      const progress = run.effect?.getComputedTiming().progress ?? 1
      run.cancel()
      return from * (1 - progress)
    }
    const leave = (by: number) => {
      leaving = true
      const gone = (run?: Animation) => {
        putBack.current = () => {
          run?.cancel()
          stand()
          leaving = false
        }
        close.current?.()
      }
      if (!animated()) return gone()
      const run = slide({ transform: `translateX(${by < 0 ? -100 : 100}%)`, opacity: 0 }, 'forwards')
      run.onfinish = () => gone(run)
    }
    const comeBack = (from: number) => {
      if (animated()) {
        const run = slide({ transform: 'none', opacity: 1 }, 'none')
        back = { run, from }
        run.onfinish = () => {
          if (back?.run === run) back = null
        }
      }
      stand()
    }

    const onStart = (event: TouchEvent) => {
      const finger = event.touches[0]
      const before = swipe
      swipe = null
      if (leaving) return
      if (before?.swiping === true) comeBack(before.by)
      if (event.touches.length !== 1 || finger === undefined) return
      const { clientX: x, clientY: y } = finger
      if (x < EDGE || x > window.innerWidth - EDGE) return
      swipe = { x, y, by: 0, zero: x, width: 0, path: [{ place: x, at: event.timeStamp }], swiping: false }
    }
    const onMove = (event: TouchEvent) => {
      const finger = event.touches[0]
      if (leaving || swipe === null || finger === undefined) return
      const across = finger.clientX - swipe.x
      swipe.path.push({ place: finger.clientX, at: event.timeStamp })
      if (!swipe.swiping) {
        const along = Math.abs(finger.clientY - swipe.y)
        if (along > SLOP && along >= Math.abs(across)) swipe = null
        if (swipe === null || Math.abs(across) < SLOP || !event.cancelable) return
        swipe.swiping = true
        swipe.width = Math.max(1, toast.offsetWidth)
        swipe.zero = swipe.x + Math.sign(across) * SLOP - caught()
      }
      event.preventDefault()
      swipe.by = finger.clientX - swipe.zero
      toast.style.transform = shift(swipe.by)
      toast.style.opacity = String(Math.max(0, 1 - Math.abs(swipe.by) / swipe.width))
    }
    const onEnd = (event: TouchEvent) => {
      const done = swipe
      swipe = null
      if (leaving || done === null || !done.swiping) return
      const way = Math.sign(done.by)
      if (event.type === 'touchend' && letOut(done.by * way, speedOf(done.path, event.timeStamp) * way, done.width)) leave(done.by)
      else comeBack(done.by)
    }
    toast.addEventListener('touchstart', onStart, { passive: true })
    // Not passive: a swipe must not scroll the page or press what is under the finger.
    toast.addEventListener('touchmove', onMove, { passive: false })
    toast.addEventListener('touchend', onEnd)
    toast.addEventListener('touchcancel', onEnd)
    return () => {
      toast.removeEventListener('touchstart', onStart)
      toast.removeEventListener('touchmove', onMove)
      toast.removeEventListener('touchend', onEnd)
      toast.removeEventListener('touchcancel', onEnd)
    }
  }, [swipeable])
}
