import { useEffect, useRef, useState, type RefObject } from 'react'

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
 * `held` — a fold the reader opened let the feed go and they have not scrolled since: only their own scroll pins it
 * again, not the browser clamping it to its end (EKR-217).
 * `end` — put it at its end again; `pinned` — at its end within the slack; `free` — the reader is elsewhere.
 */
export function afterScroll(pinned: boolean, reader: boolean, top: number, placed: number, gap: number, held = false): 'end' | 'pinned' | 'free' {
  if (pinned && (!reader || top >= placed - 1)) return gap < 1 ? 'pinned' : 'end'
  if (held && !reader) return 'free'
  return gap < PINNED_SLACK ? 'pinned' : 'free'
}

/**
 * Calls `onResize` when the feed's box or any block of its content changes size: the lines are not always its first
 * block, a chat that continues another has the "continued from" block above them (EKR-217).
 */
export function watchFeed(list: HTMLElement, onResize: () => void): () => void {
  const observer = new ResizeObserver(onResize)
  observer.observe(list)
  for (const block of Array.from(list.children)) observer.observe(block)
  return () => observer.disconnect()
}

/** The fold toggle a click inside the feed landed on: a button with `aria-expanded` that opens no menu or popup. */
function foldOf(target: EventTarget | null, list: HTMLElement): Element | null {
  const toggle = target instanceof Element ? target.closest('[aria-expanded]') : null
  return toggle !== null && list.contains(toggle) && !toggle.hasAttribute('aria-haspopup') ? toggle : null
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

const editable =(target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))

/**
 * A feed that keeps to its end until the reader scrolls up: `pin` after a change, `handlers` on the scroll box. A press
 * on the box (its scrollbar too) counts as the reader's until it is let go. `raised` — see `feedRaised`; `under` — the
 * feed is scrolled off its top, so its lines pass under the window's head (BTN-1956).
 *
 * A fold the reader opens in the feed (a click, Enter or space on its toggle) lets the feed go, so the opened line stays
 * where it is while it opens, loads and new lines come; a fold they close that leaves the feed at its end pins it again.
 */
export function useFeedPin(ref: RefObject<HTMLElement | null>) {
  const pinned = useRef(true)
  const held = useRef(false)
  const placed = useRef(0)
  const inputAt = useRef(Number.NEGATIVE_INFINITY)
  const closedAt = useRef(Number.NEGATIVE_INFINITY)
  const pressed = useRef(false)
  const [raised, setRaised] = useState(false)
  const [under, setUnder] = useState(false)
  const touched = () => {
    inputAt.current = performance.now()
  }
  const gapOf = (list: HTMLElement) => list.scrollHeight - list.scrollTop - list.clientHeight
  const pin = () => {
    const list = ref.current
    if (list === null) return
    // A fold just closed by the reader may shrink the feed back to its end with no scroll event: that end pins it.
    if (!pinned.current && !(performance.now() - closedAt.current < INPUT_MS && gapOf(list) < PINNED_SLACK)) return
    pinned.current = true
    held.current = false
    list.scrollTop = list.scrollHeight
    placed.current = list.scrollTop
  }
  const onScroll = () => {
    const list = ref.current
    if (list === null) return
    const reader = pressed.current || performance.now() - inputAt.current < INPUT_MS
    const gap = gapOf(list)
    const now = afterScroll(pinned.current, reader, list.scrollTop, placed.current, gap, held.current)
    pinned.current = now !== 'free'
    if (reader || pinned.current) held.current = false
    placed.current = list.scrollTop
    setRaised((was) => feedRaised(was, pinned.current, gap))
    setUnder(list.scrollTop > 0)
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
    // Bubbling, after React's `onChange`: the browser runs waiting microtasks after each listener, and a render among
    // them would write the field's old text over a letter React has not heard of yet (BTN-2249).
    const onInput = (event: Event) => {
      const list = ref.current
      if (list === null || !(event.target instanceof Element) || event.target.closest('dialog') !== list.closest('dialog')) return
      pin()
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('pointerup', onRelease, true)
    window.addEventListener('pointercancel', onRelease, true)
    window.addEventListener('input', onInput)
    return () => {
      window.removeEventListener('input', onInput)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('pointerup', onRelease, true)
      window.removeEventListener('pointercancel', onRelease, true)
    }
  }, [])

  // Capture: the toggle's own handler has not flipped `aria-expanded` yet. Enter and space on a button click it too.
  const onClickCapture = (event: { target: EventTarget | null }) => {
    const list = ref.current
    const toggle = list === null ? null : foldOf(event.target, list)
    if (toggle === null) return
    if (toggle.getAttribute('aria-expanded') === 'true') {
      touched()
      closedAt.current = performance.now()
      return
    }
    // The press that opened it was no scroll: a clamp while it opens must not count as the reader's and pin the feed.
    inputAt.current = Number.NEGATIVE_INFINITY
    pinned.current = false
    held.current = true
  }

  const handlers = {
    onScroll,
    onClickCapture,
    onWheel: touched,
    onTouchMove: touched,
    onPointerDown: () => {
      pressed.current = true
      touched()
    },
  }
  return { pinned, pin, handlers, raised, under }
}
