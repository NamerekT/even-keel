import { motionMs } from '../ui/landing.js'

/**
 * How a pinned chat feed takes the lines that came while the reader watched (BTN-2148): it glides their height, and a
 * session's answer taller than the view stops it at its first line. The hook side is in `feedPin.ts`.
 */

/** Room above a long answer's first line when the feed stops on it, px. */
export const ANSWER_ROOM = 8
/** How long the feed is quiet after the tab came back or the transcript was read again after an error, ms. */
export const QUIET_MS = 1000
/** How long after the feed's first lines their late layout (folds, images) is taken at once, not in a glide, ms. */
export const FILL_MS = 600
/** How long after a change of width a feed scrolled up is put back at its line, ms: entries that come near the view get their real heights meanwhile. */
export const REWRAP_MS = 300
/** The glide's length when the page's `--motion-appear` cannot be read, ms. */
const APPEAR_MS = 200

/** A new entry of the feed, measured in the feed's own coordinates. */
export interface Arrival {
  /** A text answer of the session, not a call, a question or the user's message. */
  answer: boolean
  /** Its top from the feed's content top, px. */
  top: number
  height: number
}

/**
 * Where a pinned feed stops for the entries that just came: at the first answer that does not fit into a view of
 * `view` px, with `ANSWER_ROOM` above it; `null` — nothing that long came, the feed goes to its end.
 */
export function stopAt(arrivals: Arrival[], view: number): number | null {
  const long = arrivals.find((each) => each.answer && each.height + ANSWER_ROOM > view)
  return long === undefined ? null : Math.max(0, long.top - ANSWER_ROOM)
}

/** The glide's place at `elapsed` of `duration` ms from `from` to `to`, eased out as `--motion-appear` is. */
export function glidePlace(from: number, to: number, elapsed: number, duration: number): number {
  const progress = duration <= 0 ? 1 : Math.min(1, Math.max(0, elapsed / duration))
  return from + (to - from) * (1 - (1 - progress) ** 3)
}

/** The page's `--motion-appear`, how long the feed glides. */
export function appearMs(element: Element): number {
  return motionMs(element, '--motion-appear', APPEAR_MS)
}

/** The entry's top among the feed's content, from the boxes of both: the feed may be scrolled anywhere. */
function topIn(list: HTMLElement, entry: Element): number {
  return entry.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop
}

export function arrivalOf(list: HTMLElement, entry: HTMLElement): Arrival {
  return { answer: entry.dataset.answer !== undefined, top: topIn(list, entry), height: entry.offsetHeight }
}

/** What the reader sees as the feed's place: the first entry on view with its place in the content, and the box's height. */
export interface Hold {
  entry: Element
  top: number
  view: number
}

/** The feed's hold now; found from the last entry up, since a followed feed stands near its end. */
export function holdOf(list: HTMLElement, box: Element | null): Hold | null {
  let entry = box?.lastElementChild ?? null
  if (entry === null) return null
  let top = topIn(list, entry)
  while (top > list.scrollTop && entry.previousElementSibling !== null) {
    entry = entry.previousElementSibling
    top = topIn(list, entry)
  }
  return { entry, top, view: list.clientHeight }
}

/** The line a reader who scrolled up looks at: the first entry on view and where it stands. */
export interface Mark {
  entry: Element
  /** From the box's top to the entry's, px, when it starts on view; `null` — the top edge cuts it. */
  offset: number | null
  /** The part of its height above that edge, 0…1: an entry cut by it wraps to another height at another width. */
  part: number
}

/** The first entry on view, found by halves: the reader may be anywhere in a long feed. */
export function markOf(list: HTMLElement, box: Element | null): Mark | null {
  const entries = box?.children
  if (entries === undefined || entries.length === 0) return null
  const top = list.getBoundingClientRect().top
  let low = 0
  let high = entries.length - 1
  while (low < high) {
    const middle = (low + high) >> 1
    if (entries[middle]!.getBoundingClientRect().bottom > top) high = middle
    else low = middle + 1
  }
  const entry = entries[low]!
  const rect = entry.getBoundingClientRect()
  const offset = rect.top - top
  return offset >= 0 || rect.height === 0 ? { entry, offset, part: 0 } : { entry, offset: null, part: -offset / rect.height }
}

/** Where the feed must stand for `mark` to be back in its place; `null` — its entry left the feed. */
export function placeOf(list: HTMLElement, mark: Mark): number | null {
  if (!mark.entry.isConnected) return null
  const top = topIn(list, mark.entry)
  return mark.offset === null ? top + mark.part * mark.entry.getBoundingClientRect().height : top - mark.offset
}

/**
 * How far the feed must move at once to stay as the reader sees it: `above` — by what the content above the view grew,
 * so its lines keep their place; `foot` — by what the foot took from the box, so the feed's end moves as one with it.
 */
export function shiftOf(list: HTMLElement, hold: Hold): { above: number; foot: number } {
  return { above: hold.entry.isConnected ? topIn(list, hold.entry) - hold.top : 0, foot: hold.view - list.clientHeight }
}

/** An entry shows by its opacity alone, so its height, remembered for the skip of layout (BTN-1935), stays as it is. */
export function fadeIn(entry: HTMLElement): void {
  entry.dataset.fresh = ''
  const done = (event: AnimationEvent) => {
    if (event.target !== entry) return
    delete entry.dataset.fresh
    entry.removeEventListener('animationend', done)
  }
  entry.addEventListener('animationend', done)
}
