import { useEffect, useRef, useState, type RefObject } from 'react'
import { stillMotion } from '../ui/landing.js'

/** How far from its end, px, a feed still counts as at its end. */
const PINNED_SLACK = 24
/** How long after the reader's wheel, touch or key a scroll still counts as theirs, ms: smooth scrolling runs on after it. */
const INPUT_MS = 800
// Tab too: the browser scrolls a focused link or button of the feed into view.
const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ', 'Tab'])

/**
 * What a scroll event of a feed means. It comes after the layout it was raised in: content that grew in between (late
 * layout of folds, images, the mail list) and a box that shrank back (the chat's foot laid out late, the browser clamping
 * the position) leave a pinned feed short of its end with no move of the reader's (BTN-1372). So a pinned feed lets go
 * only when the reader moved it, and not even then while it went no higher than it was put.
 * `end` — put it at its end again; `pinned` — at its end within the slack; `free` — the reader is elsewhere.
 */
export function afterScroll(pinned: boolean, reader: boolean, top: number, placed: number, gap: number): 'end' | 'pinned' | 'free' {
  if (pinned && (!reader || top >= placed - 1)) return gap < 1 ? 'pinned' : 'end'
  return gap < PINNED_SLACK ? 'pinned' : 'free'
}

/**
 * How far above its end, px, the reader must take a feed before the phone's chat field shrinks to its short draft: more
 * than the three lines the field gives back plus the slack, or the shrink itself would bring the end back and pin the feed.
 */
const RAISE_MARGIN = 120

/**
 * Whether the reader took the feed up from its end (BTN-1700): the phone's unfocused field with a draft then shows two
 * lines, not five. It rises only past the margin and comes down only when the feed is pinned again, so the field's own
 * change of height never flips it back.
 */
export function feedRaised(raised: boolean, pinned: boolean, gap: number): boolean {
  if (pinned) return false
  return raised || gap > RAISE_MARGIN
}

/** How far the feed must be from its end, px, for its button there: its last line has left the view, so the button covers none of it. */
const AWAY_GAP = 56
/** With no scroll for this long, ms, a glide to the end is over, wherever it stopped. */
const GLIDE_STOP_MS = 250

const gapOf = (list: HTMLElement) => list.scrollHeight - list.scrollTop - list.clientHeight

const editable = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))

/**
 * A feed that keeps to its end until the reader scrolls up: `pin` after a change, `handlers` on the scroll box. A press
 * on the box (its scrollbar too) counts as the reader's until it is let go. `raised` — see `feedRaised`; `under` — the
 * feed is scrolled off its top, so its lines pass under the window's head (BTN-1956). `away` — the feed is off its end
 * (BTN-2147): `toEnd` glides there and pins it, unless the reader scrolls on the way; `release` lets go of the end.
 */
export function useFeedPin(ref: RefObject<HTMLElement | null>) {
  const pinned = useRef(true)
  const placed = useRef(0)
  const inputAt = useRef(Number.NEGATIVE_INFINITY)
  const pressed = useRef(false)
  const [raised, setRaised] = useState(false)
  const [under, setUnder] = useState(false)
  const [away, setAway] = useState(false)
  /** The timer that ends a glide to the end; `null` — no glide. */
  const glide = useRef<ReturnType<typeof setTimeout> | null>(null)
  const stopGlide = () => {
    if (glide.current !== null) clearTimeout(glide.current)
    glide.current = null
  }
  const touched = () => {
    inputAt.current = performance.now()
    stopGlide()
  }
  const pin = () => {
    const list = ref.current
    if (list === null) return
    if (!pinned.current) {
      if (glide.current !== null) glideOn(list)
      else setAway(gapOf(list) > AWAY_GAP)
      return
    }
    stopGlide()
    list.scrollTop = list.scrollHeight
    placed.current = list.scrollTop
    setAway(false)
  }
  const holdEnd = () => {
    pinned.current = true
    pin()
  }
  const watchGlide = () => {
    stopGlide()
    glide.current = setTimeout(holdEnd, GLIDE_STOP_MS)
  }
  const glideOn = (list: HTMLElement) => {
    watchGlide()
    list.scrollTo({ top: list.scrollHeight, behavior: 'smooth' })
  }
  const toEnd = () => {
    const list = ref.current
    if (list === null) return
    if (stillMotion()) holdEnd()
    else glideOn(list)
  }
  const release = () => {
    stopGlide()
    pinned.current = false
  }
  const onScroll = () => {
    const list = ref.current
    if (list === null) return
    const gap = gapOf(list)
    // A glide is left to finish: pinned within the slack, the feed would jump its last pixels.
    if (glide.current !== null && !pinned.current && gap >= 1) {
      watchGlide()
      setUnder(list.scrollTop > 0)
      return
    }
    stopGlide()
    const reader = pressed.current || performance.now() - inputAt.current < INPUT_MS
    const now = afterScroll(pinned.current, reader, list.scrollTop, placed.current, gap)
    pinned.current = now !== 'free'
    placed.current = list.scrollTop
    setRaised((was) => feedRaised(was, pinned.current, gap))
    setUnder(list.scrollTop > 0)
    setAway(now === 'free' && gap > AWAY_GAP)
    if (now === 'end') pin()
  }

  // Keys scroll the box from anywhere in its window, a typed space or arrow does not.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (SCROLL_KEYS.has(event.key) && (event.key === 'Tab' || !editable(event.target))) touched()
    }
    const onRelease = () => {
      if (pressed.current) touched()
      pressed.current = false
    }
    // A delete that leaves an empty last line in a growing field: Chrome lays the field out a line short for a moment
    // and clamps the feed up; the scroll event comes a frame late, so put it back before the paint (BTN-1967).
    const onInput = (event: Event) => {
      const list = ref.current
      if (list === null || !(event.target instanceof Element) || event.target.closest('dialog') !== list.closest('dialog')) return
      pin()
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('pointerup', onRelease, true)
    window.addEventListener('pointercancel', onRelease, true)
    window.addEventListener('input', onInput, true)
    return () => {
      window.removeEventListener('input', onInput, true)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('pointerup', onRelease, true)
      window.removeEventListener('pointercancel', onRelease, true)
      stopGlide()
    }
  }, [])

  const handlers = {
    onScroll,
    onWheel: touched,
    onTouchMove: touched,
    onPointerDown: () => {
      pressed.current = true
      touched()
    },
  }
  return { pinned, pin, handlers, raised, under, away, toEnd, release }
}
