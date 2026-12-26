import { useEffect, useRef, useState, type RefObject, type TouchEvent } from 'react'
import { stillMotion } from '../ui/landing.js'
import { FILL_MS, QUIET_MS, REWRAP_MS, appearMs, arrivalOf, fadeIn, glidePlace, holdOf, markOf, placeOf, shiftOf, stopAt, type Hold, type Mark } from './feedFollow.js'

/** How far from its end, px, a feed still counts as at its end. */
const PINNED_SLACK = 24
/** How long after the reader's wheel, touch or key a scroll still counts as theirs, ms: smooth scrolling runs on after it. */
const INPUT_MS = 800
// Tab too: the browser scrolls a focused link or button of the feed into view.
const SCROLL_KEYS = new Map<string, Way>([
  ['ArrowUp', 'up'], ['PageUp', 'up'], ['Home', 'up'], ['ArrowDown', 'down'], ['PageDown', 'down'], ['End', 'down'], [' ', 'down'], ['Tab', 'any'],
])
/** How far down, px, the reader's input must turn back to count as a way down: a slow finger trembles. */
const TURN = 4

/** Where the reader's input takes the feed; `any` — a press on the box or its scrollbar, which does not say. */
type Way = 'up' | 'down' | 'any'

/**
 * What a scroll event of a feed means. It comes after the layout it was raised in: content that grew in between (late
 * layout of folds, images, the mail list) and a box that shrank back (the chat's foot laid out late, the browser clamping
 * the position) leave a pinned feed short of its end with no move of the reader's (BTN-1372). So a pinned feed lets go
 * only when the reader moved it up, and then at once, however small the step (EKR-253); a free one is pinned again only
 * on a move down to its end. `way` — the reader's input, null when the scroll is not theirs; `placed` — the last `top`.
 * `held` — a fold the reader opened let the feed go and they have not scrolled since: only their own scroll pins it
 * again, not the browser clamping it to its end (EKR-217).
 * `end` — put it at its end again; `pinned` — at its end within the slack; `free` — the reader is elsewhere.
 */
export function afterScroll(pinned: boolean, way: Way | null, top: number, placed: number, gap: number, held = false): 'end' | 'pinned' | 'free' {
  const moved = top - placed
  if (pinned) {
    // A press that comes with a clamp leaves the feed at its end; past the end a phone's overscroll bounces back up.
    if (moved < 0 && ((way === 'up' && gap > 0) || (way === 'any' && gap >= 1))) return 'free'
    if (gap < 1) return 'pinned'
    return way !== null && moved > 0 && gap < PINNED_SLACK ? 'pinned' : 'end'
  }
  if (held && way === null) return 'free'
  if (way === 'up') return gap <= 0 || (moved > 0 && gap < 1) ? 'pinned' : 'free'
  return gap < (moved < 0 ? 1 : PINNED_SLACK) ? 'pinned' : 'free'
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

/**
 * What a click inside the feed unfolds: a button with `aria-expanded` that opens no menu or popup, or one that brings more
 * into an open block (`data-unfolds`, a cut output's "Show all"): a pinned feed would carry that block away to its end.
 */
function foldOf(target: EventTarget | null, list: HTMLElement): Element | null {
  const toggle = target instanceof Element ? target.closest('[aria-expanded], [data-unfolds]') : null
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

/** How far the feed must be from its end, px, for its button there: its last line has left the view, so the button covers none of it. */
const AWAY_GAP = 56
/** With no scroll for this long, ms, a glide to the end is over, wherever it stopped. */
const GLIDE_STOP_MS = 250
/** How far from the view's edges, px, a place asked for by `reveal` must stand to be left where it is. */
const REVEAL_ROOM = 48
/** The most of a glide one frame shows, ms: after a heavy render it goes on from where it is, not from where it would be. */
const FRAME_MS = 34
/** With no change of height for this long, ms, a fold the reader closed has finished. */
const SETTLE_MS = 80

const gapOf = (list: HTMLElement) => list.scrollHeight - list.scrollTop - list.clientHeight
const endOf = (list: HTMLElement) => list.scrollHeight - list.clientHeight

/** A glide of the feed: from where and when, to which place, and where it got to at `last`. */
interface Flow {
  frame: number
  from: number
  start: number
  goal: number
  at: number
  last: number
  /** The feed's end, read again each frame; `null` — `goal` is a line of the content. */
  to: (() => number) | null
}

const editable = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))

/**
 * A feed that keeps to its end until the reader scrolls up: `pin` after a change, `handlers` on the scroll box. A press
 * on the box (its scrollbar too) counts as the reader's until it is let go. `raised` — see `feedRaised`; `under` — the
 * feed is scrolled off its top, so its lines pass under the window's head (BTN-1956). `away` — the feed is off its end
 * (BTN-2147): `toEnd` glides there and pins it, unless the reader scrolls on the way; `release` lets go of the end;
 * `reveal` brings a place of the feed into view (BTN-2218).
 *
 * With `entries`, the selector of the list whose children are the feed's entries, `follow` after new lines takes the
 * ones that came while the reader watched (BTN-2148, `feedFollow.ts`): they fade in and a pinned feed glides their
 * height, or stops at the first line of a long answer and lets go of the end. `refill` — the feed's next lines are its
 * first, shown at its end at once; `hush` — the lines read in a moment catch up, shown at once too.
 *
 * Another width wraps every line anew: a pinned feed stays at its end, one scrolled up keeps the line the reader looks at
 * (BTN-2219).
 *
 * A fold the reader opens in the feed (a click, Enter or space on its toggle) lets the feed go, so the opened line stays
 * where it is while it opens, loads and new lines come; a fold they close that leaves the feed at its end pins it again.
 */
export function useFeedPin(ref: RefObject<HTMLElement | null>, entries?: string) {
  const pinned = useRef(true)
  const held = useRef(false)
  const placed = useRef(0)
  const inputAt = useRef(Number.NEGATIVE_INFINITY)
  const closedAt = useRef(Number.NEGATIVE_INFINITY)
  const pressed = useRef(false)
  const way = useRef<Way>('any')
  const turned = useRef(0)
  const fingerAt = useRef(0)
  const [raised, setRaised] = useState(false)
  const [under, setUnder] = useState(false)
  const [away, setAway] = useState(false)
  /** The timer that ends a glide to the end; `null` — no glide. */
  const glide = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** The entries already on view: any other child of `entries` is new. */
  const seen = useRef(new WeakSet<Element>())
  /** The feed's first lines are yet to come: they show at once. */
  const filling = useRef(true)
  const quietUntil = useRef(Number.NEGATIVE_INFINITY)
  /** Until then the late layout of the first lines is taken at once. */
  const filledAt = useRef(Number.NEGATIVE_INFINITY)
  /** The glide that follows the content; `null` — none. */
  const flow = useRef<Flow | null>(null)
  /** What a followed feed stands by; `null` — the feed is the reader's, or was never placed. */
  const hold = useRef<Hold | null>(null)
  /** The content's height at the last change, and the wait for a closing fold to stand still. */
  const tall = useRef(0)
  /** The feed's width at the last change; `null` — not read yet. */
  const wide = useRef<number | null>(null)
  /** The reader's line in a feed scrolled up, and until when a change of width puts it back. */
  const mark = useRef<Mark | null>(null)
  const markUntil = useRef(Number.NEGATIVE_INFINITY)
  const settling = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const stopGlide = () => {
    if (glide.current !== null) clearTimeout(glide.current)
    glide.current = null
  }
  const stopFlow = () => {
    if (flow.current !== null) cancelAnimationFrame(flow.current.frame)
    flow.current = null
  }
  const recent = () => performance.now() - inputAt.current < INPUT_MS
  /** The reader's input: it stops the feed's own movement. */
  const heard = () => {
    inputAt.current = performance.now()
    markUntil.current = Number.NEGATIVE_INFINITY
    stopGlide()
    stopFlow()
  }
  const touched = (to: Way) => {
    way.current = to
    turned.current = 0
    heard()
  }
  /** Input of the wheel or a finger that takes the feed `by` px down; negative — up. */
  const steered = (by: number) => {
    if (by < 0) return touched('up')
    if (by > 0 && way.current === 'up' && recent() && turned.current + by < TURN) {
      turned.current += by
      heard()
      return
    }
    touched(by > 0 ? 'down' : recent() ? way.current : 'any')
  }
  /** Remembers the reader's line; not at a width the feed has not taken yet, when the line has already gone. */
  const note = () => {
    const list = ref.current
    if (list === null || entries === undefined || (wide.current !== null && wide.current !== list.clientWidth)) return
    mark.current = markOf(list, list.querySelector(entries))
  }
  const letGo = () => {
    pinned.current = false
    hold.current = null
    note()
  }
  /** Puts the reader's line back where it stood: twice, for at the new place the entries around it get their own heights. */
  const stay = (list: HTMLElement) => {
    if (mark.current === null) return
    list.scrollTop = placeOf(list, mark.current) ?? list.scrollTop
    list.scrollTop = placeOf(list, mark.current) ?? list.scrollTop
    placed.current = list.scrollTop
    // A width at which the feed ends right here is no move to its end.
    held.current = true
  }
  /** Whether nobody watches the feed move, or wants it to: a change is then shown at once. */
  const still = () => stillMotion() || document.visibilityState === 'hidden' || performance.now() < quietUntil.current
  const keep = (list: HTMLElement) => {
    placed.current = list.scrollTop
    hold.current = entries === undefined ? null : holdOf(list, list.querySelector(entries))
  }
  const pin = () => {
    const list = ref.current
    if (list === null) return
    clearTimeout(settling.current)
    const shrinks = list.scrollHeight < tall.current
    tall.current = list.scrollHeight
    // Another width wraps every line anew: a glide would trail behind a dragged edge, the feed's end under the foot.
    const rewrapped = wide.current !== null && wide.current !== list.clientWidth
    wide.current = list.clientWidth
    if (rewrapped && pinned.current) stopFlow()
    if (flow.current !== null) {
      carry(list, flow.current)
      return
    }
    // A fold just closed by the reader may shrink the feed back to its end with no scroll event: that end pins it.
    const closing = performance.now() - closedAt.current < INPUT_MS
    if (!pinned.current && closing && gapOf(list) < PINNED_SLACK) pinned.current = true
    if (!pinned.current) {
      if (glide.current !== null) {
        glideOn(list)
        return
      }
      if (rewrapped) markUntil.current = performance.now() + REWRAP_MS
      if (performance.now() < markUntil.current) stay(list)
      else note()
      setAway(gapOf(list) > AWAY_GAP)
      return
    }
    stopGlide()
    held.current = false
    setAway(false)
    const kept = hold.current
    if (entries === undefined || rewrapped || filling.current || performance.now() < filledAt.current || still()) {
      list.scrollTop = list.scrollHeight
    } else {
      if (kept !== null) {
        const { above, foot } = shiftOf(list, kept)
        const place = placed.current + above + foot
        // Lower than that it may stand by the reader's own scroll.
        const reader = pressed.current || recent()
        if (place > list.scrollTop + 0.5 || (!reader && place < list.scrollTop - 0.5)) list.scrollTop = place
      }
      // A closing fold still has px to give back: going to the end now, the feed would be pulled up and down again.
      if (closing && shrinks) settling.current = setTimeout(pin, SETTLE_MS)
      else if (gapOf(list) >= 1) flowTo(list, () => endOf(list))
    }
    keep(list)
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
    stopFlow()
    if (stillMotion()) holdEnd()
    else glideOn(list)
  }
  const release = () => {
    stopGlide()
    stopFlow()
    letGo()
  }
  /**
   * Brings a place of the feed into view, its middle to the view's middle, and lets go of the end; one already in view
   * does not move. `rect` is read again on the way: heights away from the view are estimates until it comes near.
   */
  const reveal = (rect: () => DOMRect | null) => {
    const list = ref.current
    const first = rect()
    if (list === null || first === null) return
    const view = list.getBoundingClientRect()
    // A place taller than the view goes by its first lines.
    const room = Math.max(0, list.clientHeight - 2 * REVEAL_ROOM)
    if (first.top >= view.top + REVEAL_ROOM && first.top + Math.min(first.height, room) <= view.top + list.clientHeight - REVEAL_ROOM) return
    release()
    let goal: number | null = null
    const place = () => {
      const now = rect()
      if (now === null) return goal ?? list.scrollTop
      const top = list.scrollTop + now.top - list.getBoundingClientRect().top - (list.clientHeight - Math.min(now.height, room)) / 2
      const next = Math.max(0, Math.min(top, endOf(list)))
      // The browser rounds a scroll to device pixels: that is no move of the place.
      if (goal === null || Math.abs(next - goal) > 2) goal = next
      return goal
    }
    if (!still()) {
      flowTo(list, place)
      return
    }
    // Twice: at the new place the entries around it get their own heights.
    list.scrollTop = place()
    list.scrollTop = place()
    placed.current = list.scrollTop
    setAway(gapOf(list) > AWAY_GAP)
  }
  /** Moves a glide under way along with the content above the view and with the foot: the glide is only the rest. */
  const carry = (list: HTMLElement, run: Flow) => {
    if (hold.current === null) return
    const { above, foot } = shiftOf(list, hold.current)
    const by = above + (run.to === null ? 0 : foot)
    if (by !== 0) {
      run.at += by
      run.from += by
      run.goal += by
      list.scrollTop = run.at
    }
    keep(list)
  }
  /**
   * Glides the feed from where it is to `to`, or to the place a function gives, read again each frame: an end
   * that moved starts the glide over from where it got to, so it turns there and never jumps the rest. Then the feed is
   * pinned or left where it stopped.
   */
  const flowTo = (list: HTMLElement, to: number | (() => number)) => {
    stopFlow()
    const duration = appearMs(list)
    const now = performance.now()
    const end = typeof to === 'function' ? to : null
    const run: Flow = { frame: 0, from: list.scrollTop, at: list.scrollTop, goal: typeof to === 'function' ? to() : to, start: now, last: now, to: end }
    const step = () => {
      const time = performance.now()
      // The first step counts as one frame however long the new lines took to draw, or half the way would go in it.
      const late = time - run.last - (run.last === run.start ? FRAME_MS / 2 : FRAME_MS)
      if (late > 0) {
        run.start += late
        run.last += late
      }
      carry(list, run)
      const goal = end === null ? run.goal : end()
      if (Math.abs(goal - run.goal) > 0.5) {
        run.from = run.at
        run.start = run.last
        run.goal = goal
      }
      run.at = glidePlace(run.from, run.goal, time - run.start, duration)
      run.last = time
      list.scrollTop = run.at
      keep(list)
      if (time - run.start < duration) {
        run.frame = requestAnimationFrame(step)
        return
      }
      flow.current = null
      pin()
    }
    flow.current = run
    run.frame = requestAnimationFrame(step)
  }
  /** Ends a glide at its place at once: a tab in the background draws no frames. */
  const finishFlow = () => {
    const list = ref.current
    const run = flow.current
    if (list === null || run === null) return
    stopFlow()
    list.scrollTop = run.to === null ? run.goal : run.to()
    keep(list)
    pin()
  }
  const follow = () => {
    const list = ref.current
    const box = entries === undefined ? null : (list?.querySelector(entries) ?? null)
    if (list === null || box === null) {
      pin()
      return
    }
    const children = [...box.children]
    const added = children.filter((each): each is HTMLElement => each instanceof HTMLElement && !seen.current.has(each))
    // Entries above all those on view are an earlier part of the chat, not news (BTN-1920).
    const first = children.findIndex((each) => seen.current.has(each))
    for (const each of added) seen.current.add(each)
    if (filling.current) {
      pin()
      filling.current = false
      filledAt.current = performance.now() + FILL_MS
      return
    }
    const news = first < 0 ? added : added.filter((each) => children.indexOf(each) > first)
    if (news.length === 0) {
      pin()
      return
    }
    const atOnce = still()
    if (!atOnce) news.forEach(fadeIn)
    if (!pinned.current) {
      pin()
      return
    }
    const stop = stopAt(news.map((each) => arrivalOf(list, each)), list.clientHeight)
    if (stop !== null) {
      // The reader reads the answer from its start; the button at the bottom takes them on to the end.
      stopGlide()
      const top = Math.min(stop, endOf(list))
      pinned.current = false
      if (!atOnce) {
        flowTo(list, top)
        return
      }
      stopFlow()
      list.scrollTop = top
      placed.current = list.scrollTop
      pin()
      return
    }
    if (atOnce) stopFlow()
    pin()
  }
  /**
   * Makes `change`, which puts content above the view, and keeps the line the reader looks at where it is (BTN-1920): the
   * box has no scroll anchoring of the browser's. `change` must draw at once. A glide under way goes on from there.
   */
  const keepPlace = (change: () => void) => {
    const list = ref.current
    const box = entries === undefined ? null : (list?.querySelector(entries) ?? null)
    const at = list === null ? null : markOf(list, box)
    change()
    if (list === null || at === null) return
    const before = list.scrollTop
    list.scrollTop = placeOf(list, at) ?? before
    // Twice: at the new place the entries around it get their own heights.
    list.scrollTop = placeOf(list, at) ?? list.scrollTop
    const run = flow.current
    if (run !== null) {
      const by = list.scrollTop - run.at
      run.at += by
      run.from += by
      run.goal += by
    }
    keep(list)
    note()
    setUnder(list.scrollTop > 0)
  }
  const refill = () => {
    stopFlow()
    seen.current = new WeakSet()
    filling.current = true
    hold.current = null
    pinned.current = true
  }
  const hush = () => {
    quietUntil.current = performance.now() + QUIET_MS
  }
  const onScroll = () => {
    const list = ref.current
    if (list === null) return
    // The feed's own glide: the reader's input has stopped it before their scroll comes.
    if (flow.current !== null) {
      setUnder(list.scrollTop > 0)
      return
    }
    const gap = gapOf(list)
    // A glide is left to finish: pinned within the slack, the feed would jump its last pixels.
    if (glide.current !== null && !pinned.current && gap >= 1) {
      watchGlide()
      setUnder(list.scrollTop > 0)
      return
    }
    stopGlide()
    // Input takes `markUntil` away: a scroll before it is the change of width's, however fresh the input before that.
    const reader = performance.now() >= markUntil.current && (pressed.current || recent()) ? way.current : null
    const now = afterScroll(pinned.current, reader, list.scrollTop, placed.current, gap, held.current)
    // A scroll event of the feed's own placing is no new line of the reader's.
    if (now === 'pinned' || now === 'end') pinned.current = true
    else if (pinned.current || list.scrollTop !== placed.current) letGo()
    if (reader !== null || pinned.current) held.current = false
    // `end` is left to `pin`: it knows from the feed's last place what moved it.
    if (now === 'pinned') keep(list)
    else if (now === 'free') placed.current = list.scrollTop
    setRaised((was) => feedRaised(was, pinned.current, gap))
    setUnder(list.scrollTop > 0)
    setAway(now === 'free' && gap > AWAY_GAP)
    if (now === 'end') pin()
  }

  // Keys scroll the box from anywhere in its window, a typed space or arrow does not.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const to = SCROLL_KEYS.get(event.key)
      if (to !== undefined && (event.key === 'Tab' || !editable(event.target))) touched(event.key === ' ' && event.shiftKey ? 'up' : to)
    }
    const onRelease = () => {
      // The way stays: the browser cancels a finger's press as soon as it scrolls by it.
      if (pressed.current) heard()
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
    // Back on the tab, the lines read in the background are no news to glide in.
    const onShown = () => {
      if (document.visibilityState === 'hidden') finishFlow()
      else hush()
    }
    window.addEventListener('input', onInput)
    document.addEventListener('visibilitychange', onShown)
    return () => {
      window.removeEventListener('input', onInput)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('pointerup', onRelease, true)
      window.removeEventListener('pointercancel', onRelease, true)
      document.removeEventListener('visibilitychange', onShown)
      clearTimeout(settling.current)
      stopGlide()
      stopFlow()
    }
  }, [])

  // Capture: the toggle's own handler has not flipped `aria-expanded` yet. Enter and space on a button click it too.
  const onClickCapture = (event: { target: EventTarget | null }) => {
    const list = ref.current
    const toggle = list === null ? null : foldOf(event.target, list)
    if (toggle === null) return
    if (toggle.getAttribute('aria-expanded') === 'true') {
      touched('any')
      closedAt.current = performance.now()
      return
    }
    // The press that opened it was no scroll: a clamp while it opens must not count as the reader's and pin the feed.
    inputAt.current = Number.NEGATIVE_INFINITY
    // Nor does a close just before it: its end is no longer the feed's.
    closedAt.current = Number.NEGATIVE_INFINITY
    clearTimeout(settling.current)
    stopGlide()
    stopFlow()
    letGo()
    held.current = true
  }

  const handlers = {
    onScroll,
    onClickCapture,
    onWheel: (event: { deltaY: number }) => steered(event.deltaY),
    onTouchStart: (event: TouchEvent) => {
      fingerAt.current = event.touches[0]?.clientY ?? 0
    },
    onTouchMove: (event: TouchEvent) => {
      const y = event.touches[0]?.clientY ?? fingerAt.current
      steered(fingerAt.current - y)
      fingerAt.current = y
    },
    onPointerDown: () => {
      pressed.current = true
      touched('any')
    },
  }
  return { pinned, pin, follow, refill, hush, keepPlace, handlers, raised, under, away, toEnd, release, reveal }
}
