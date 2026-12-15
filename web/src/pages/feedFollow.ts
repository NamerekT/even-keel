/**
 * How a pinned chat feed takes the lines that came while the reader watched (BTN-2148): it glides their height, and a
 * session's answer taller than the view stops it at its first line. The hook side is in `feedPin.ts`.
 */

/** Room above a long answer's first line when the feed stops on it, px. */
export const ANSWER_ROOM = 8
/** How long the feed is quiet after the tab came back or the transcript was read again after an error, ms. */
export const QUIET_MS = 1000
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

/** The page's `--motion-appear` in ms, read from the element's styles. */
export function appearMs(element: Element): number {
  const value = getComputedStyle(element).getPropertyValue('--motion-appear').trim()
  const seconds = /^([\d.]+)s$/.exec(value)?.[1]
  const millis = /^([\d.]+)ms$/.exec(value)?.[1]
  if (millis !== undefined) return Number(millis)
  return seconds === undefined ? APPEAR_MS : Number(seconds) * 1000
}

/** The entry's place among the feed's content, from the boxes of both: the feed may be scrolled anywhere. */
export function arrivalOf(list: HTMLElement, entry: HTMLElement): Arrival {
  return {
    answer: entry.dataset.answer !== undefined,
    top: entry.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop,
    height: entry.offsetHeight,
  }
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
