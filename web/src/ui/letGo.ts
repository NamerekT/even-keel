/** How far a finger goes before it pulls a sheet or a toast, px: less is a tap, and more is already the browser's own scroll. */
export const SLOP = 8
/** The share of its size along the pull a panel is pulled by to close when let go. */
const FAR = 1 / 3
/** The speed of a flick that closes it from anywhere, px a ms, over the last moments of the pull: a lifting finger slows down. */
export const FLICK = 0.35
const FLICK_MS = 100

/** Whether a panel pulled `by` px out of its `size`, let go at `speed` px a ms the same way, closes rather than comes back. */
export function letOut(by: number, speed: number, size: number): boolean {
  return by > size * FAR || (by > 0 && speed > FLICK)
}

/** Where the finger was along the pull, px, and when, ms. */
export type FingerPath = { place: number; at: number }[]

/** The finger's speed along the pull over the last `FLICK_MS` before `now`, 0 when it stood still by then. */
export function speedOf(path: FingerPath, now: number): number {
  const late = path.filter(({ at }) => now - at <= FLICK_MS)
  return late.length < 2 ? 0 : (late.at(-1)!.place - late[0]!.place) / Math.max(1, now - late[0]!.at)
}
