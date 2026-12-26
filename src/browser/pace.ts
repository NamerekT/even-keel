/** The most frames on their way at once: a third of a second of video. */
const MOST = 12
const FIRST = 3
/** Over the way's own time, ms: this late is still no queue, and this late is one. */
const FREE_MS = 60
const LATE_MS = 150
/** The way's own time is the shortest of so many last answers. */
const REMEMBERED = 60
const SLOW_MS = 3_000

/**
 * How many frames of a video may be on one way at once (BTN-2480, `docs/browser/live.md`): more while they arrive in the
 * way's own time, fewer once they wait in it. A frame once encoded cannot be left out, so what does not fit is never made.
 */
export class Pace {
  private readonly waiting: Array<{ n: number; at: number }> = []
  private delays: number[] = []
  private room = FIRST
  private slowUntil = 0

  constructor(private readonly now: () => number = () => performance.now()) {}

  sent(n: number): void {
    this.waiting.push({ n, at: this.now() })
  }

  /** Frame `n` and those before it have arrived. */
  arrived(n: number): void {
    const count = this.waiting.filter((each) => each.n <= n).length
    if (count === 0) return
    const last = this.waiting.splice(0, count).at(-1)!
    const delay = this.now() - last.at
    this.delays = [...this.delays.slice(1 - REMEMBERED), delay]
    const over = delay - Math.min(...this.delays)
    if (over <= FREE_MS) this.room = Math.min(MOST, this.room + count / 2)
    else if (over > LATE_MS) {
      this.room = Math.max(1, this.room * 0.7)
      this.slowUntil = this.now() + SLOW_MS
    }
  }

  /** How many more may be sent now. */
  get free(): number {
    return Math.max(0, Math.floor(this.room) - this.waiting.length)
  }

  get onWay(): number {
    return this.waiting.length
  }

  /** Frames waited in the way lately. */
  get slow(): boolean {
    return this.now() < this.slowUntil
  }
}
