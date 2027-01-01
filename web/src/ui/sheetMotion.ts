import { useEffect, useRef, type RefObject } from 'react'
import { motionMs, stillMotion } from './landing.js'
import { SLOP, speedOf, type FingerPath } from './letGo.js'
import { halfPlace, placeAfter, type SheetPlace } from './sheetHalf.js'

/** The length of the paused fade a finger moves along, ms: any would do. */
const FADE = 1000

/** How dim the page behind is now: less than whole while the sheet still opens. */
function shadeOf(sheet: HTMLElement): number {
  const { opacity } = getComputedStyle(sheet, '::backdrop')
  return opacity === '' ? 1 : Number(opacity)
}

/**
 * The dimmed page behind a pulled sheet. `follow` takes the share of what shows of it at rest the sheet is down by, 1 being off the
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
      share = Math.max(0, Math.min(1, down))
      if (held === null) {
        if (share === 0) return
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

interface Pull {
  x: number
  y: number
  path: FingerPath
  /** A pull up is the sheet's too: it stands half-way. */
  raises: boolean
  /** Set once the finger has gone past the slop. */
  moves: {
    /** How far below its whole place the sheet was less where the finger was, px. */
    zero: number
    /** How far below its whole place the sheet is, px. */
    down: number
    /** The half-way place below the whole one, px; 0 — it has none. */
    half: number
    height: number
  } | null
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

/** A toast stands inside the sheet while the sheet is on top (`ToastStack`), and is no part of it. */
function onToast(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('.toasts') !== null
}

/** How far down a transform, its own or an animation's, has the sheet now, px. */
function shiftOf(sheet: HTMLElement): number {
  return Number(/^matrix\(.*,\s*(-?[\d.e-]+)\)$/.exec(getComputedStyle(sheet).transform)?.[1] ?? 0)
}

/**
 * How a `BottomSheet` moves: the returned `leave` slides it below the screen's edge from wherever it stands and then
 * calls `onClose`, at once with reduced motion. A finger pulls the sheet down by any part of it while what is under the
 * finger is scrolled to its top: it follows the finger, closes when let go far enough or with a flick, and comes back
 * otherwise, or once a second finger touches it. The dimmed page behind follows too, the lighter the lower the sheet.
 * The sheet carries `data-moved` once moved, so its opening does not play again, and `data-leaving` on the way out.
 *
 * With `peek` (`halfPlace`) it opens half-way, and a pull up by any part opens it whole and goes on into its scroll; the
 * dimming changes only below the half-way place. `refit` cuts it anew after its room has changed.
 */
export function useSheetMotion(
  ref: RefObject<HTMLElement | null>,
  onClose: () => void,
  peek?: (sheet: HTMLElement) => number | null,
): { leave: () => void; refit: () => void } {
  const leaving = useRef(false)
  const close = useRef(onClose)
  close.current = onClose
  const measure = useRef(peek)
  measure.current = peek
  const shade = useRef<ReturnType<typeof backdropShade> | null>(null)
  const stop = useRef(() => {})
  const fit = useRef(() => {})

  const leave = () => {
    const sheet = ref.current
    if (leaving.current) return
    leaving.current = true
    stop.current()
    if (!stillMotion()) shade.current?.settle('none')
    if (sheet === null) close.current()
    else slideOut(sheet, 'translateY(100%)', () => close.current())
  }

  useEffect(() => {
    const sheet = ref.current
    if (sheet === null) return
    let pull: Pull | null = null
    let place: SheetPlace = measure.current === undefined ? 'whole' : 'half'
    let glide: Animation | null = null
    const half = halfPlace(sheet, () => measure.current?.(sheet) ?? null)
    const dimmed = (shade.current = backdropShade(sheet))
    const resting = () => !leaving.current && glide === null && (pull?.moves ?? null) === null

    const refit = (fit.current = () => {
      if (place === 'half' && resting()) half.cut()
    })
    const rest = () => {
      glide = null
      sheet.style.transform = ''
      refit()
    }
    /** Moves the sheet, laid out whole, to `down` px below its whole place from where its transform has it. */
    const glideTo = (down: number) => {
      const from = sheet.style.transform
      sheet.style.transform = down === 0 ? '' : `translateY(${down}px)`
      if (stillMotion() || typeof sheet.animate !== 'function') return rest()
      const to = sheet.style.transform || 'none'
      glide = sheet.animate([{ transform: from }, { transform: to }], { duration: motionMs(sheet, '--motion-fast', 150), easing: 'ease-out' })
      glide.onfinish = rest
    }
    /** Stops the sheet where its way to a place has it. */
    const caught = (stop.current = () => {
      if (glide === null) return
      const down = shiftOf(sheet)
      glide.cancel()
      glide = null
      sheet.style.transform = `translateY(${down}px)`
    })
    const putBack = ({ half }: NonNullable<Pull['moves']>) => {
      const down = place === 'half' ? half : 0
      if (down > 0) sheet.scrollTop = 0
      dimmed.settle('whole')
      glideTo(down)
    }
    const begin = (from: number) => {
      const cut = half.height()
      const shown = sheet.offsetHeight
      const down = shiftOf(sheet)
      caught()
      sheet.dataset.moved = ''
      half.uncut()
      const height = sheet.offsetHeight
      return { zero: height - shown + down - from, down: 0, half: cut === null ? 0 : height - cut, height }
    }

    const onStart = (event: TouchEvent) => {
      const finger = event.touches[0]
      const before = pull?.moves ?? null
      pull = null
      if (leaving.current) return
      // A second finger mid-pull ends it.
      if (before !== null) putBack(before)
      if (event.touches.length !== 1 || finger === undefined || onToast(event.target) || scrolledDown(event.target, sheet)) return
      const raises = place === 'half' && half.height() !== null
      pull = { x: finger.clientX, y: finger.clientY, path: [{ place: finger.clientY, at: event.timeStamp }], raises, moves: null }
    }
    const onMove = (event: TouchEvent) => {
      const finger = event.touches[0]
      if (leaving.current || pull === null || finger === undefined) return
      // What the sheet holds is being carried by the finger (`data-holding`): the sheet stays.
      if (sheet.dataset.holding !== undefined) {
        pull = null
        return
      }
      const by = finger.clientY - pull.y
      pull.path.push({ place: finger.clientY, at: event.timeStamp })
      if (pull.moves === null) {
        if (Math.abs(finger.clientX - pull.x) > SLOP || (by < -SLOP && !pull.raises)) pull = null
        if (pull === null || Math.abs(by) < SLOP || !event.cancelable) return
        pull.moves = begin(pull.y + Math.sign(by) * SLOP)
      }
      event.preventDefault()
      const { moves } = pull
      const to = moves.zero + finger.clientY
      moves.down = Math.max(0, to)
      sheet.style.transform = `translateY(${moves.down}px)`
      // Past its whole place the finger goes on into the list, and back out of it.
      if (moves.half > 0 && (to < 0 || sheet.scrollTop > 0)) sheet.scrollTop = Math.max(0, -to)
      dimmed.follow((moves.down - moves.half) / Math.max(1, moves.height - moves.half))
    }
    const onEnd = (event: TouchEvent) => {
      const done = pull
      pull = null
      if (leaving.current || done === null || done.moves === null) return
      const { down, half, height } = done.moves
      if (event.type === 'touchend') {
        const to = placeAfter({ from: place, down, speed: speedOf(done.path, event.timeStamp), half, height })
        if (to === 'out') return leave()
        if (half > 0) place = to
      }
      putBack(done.moves)
    }
    // The browser scrolls the cut sheet to a row focused below the cut, by a keyboard or a screen reader, and a wheel does too.
    const onScroll = () => {
      if (place !== 'half' || !resting()) return
      half.cut()
      if (sheet.scrollTop <= 0) return
      const top = () => sheet.firstElementChild!.getBoundingClientRect().top
      const before = top()
      place = 'whole'
      sheet.dataset.moved = ''
      half.uncut()
      const down = before - top()
      if (Math.abs(down) < 1) return
      sheet.style.transform = `translateY(${down}px)`
      glideTo(0)
    }

    sheet.addEventListener('touchstart', onStart, { passive: true })
    // Not passive: a pull must not scroll or refresh the page under it.
    sheet.addEventListener('touchmove', onMove, { passive: false })
    sheet.addEventListener('touchend', onEnd)
    sheet.addEventListener('touchcancel', onEnd)
    sheet.addEventListener('scroll', onScroll)
    window.addEventListener('resize', refit)
    const content = new ResizeObserver(refit)
    if (sheet.firstElementChild !== null) content.observe(sheet.firstElementChild)
    return () => {
      sheet.removeEventListener('touchstart', onStart)
      sheet.removeEventListener('touchmove', onMove)
      sheet.removeEventListener('touchend', onEnd)
      sheet.removeEventListener('touchcancel', onEnd)
      sheet.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', refit)
      content.disconnect()
    }
  }, [])

  return { leave, refit: () => fit.current() }
}
