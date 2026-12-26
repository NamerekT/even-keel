/**
 * When the mirror is checked against its page (BTN-2483): once the page is still after a press, and once more when the
 * machine told it whole again for a difference. Never while nothing is pressed.
 */
import type { MirrorHead } from '../../../src/browser/mirror-shape.js'
import type { Drawn } from './drawn.js'
import { lookAt } from './look.js'
import type { FromFrame } from './messages.js'

/** The page is still when nothing of it came for this long, and nothing was scrolled here. */
const STILL_MS = 1_000
/** A page that never stands still is looked at this long after the press all the same. */
const LONGEST_MS = 6_000
/** A document told anew this soon after a check is the machine's answer to it, and is checked too. */
const ANSWER_MS = 10_000

export class Checker {
  private head: MirrorHead | undefined
  private timer: ReturnType<typeof setTimeout> | undefined
  /** Grows with every press: a look begun before it is dropped. */
  private turn = 0
  private since = 0
  private changed = 0
  private sent: { doc: string; at: number } | undefined

  constructor(
    private readonly drawn: Drawn,
    private readonly tell: (message: FromFrame) => void,
  ) {}

  pressed(): void {
    this.sent = undefined
    this.arm()
  }

  scrolled(): void {
    this.changed = performance.now()
  }

  applied(head: MirrorHead): void {
    this.head = head
    this.changed = performance.now()
    const { sent } = this
    if (sent !== undefined && head.full && head.doc !== sent.doc && performance.now() - sent.at < ANSWER_MS) {
      this.sent = undefined
      this.arm()
    }
  }

  private arm(): void {
    this.turn++
    this.since = this.changed = performance.now()
    this.wait()
  }

  private wait(): void {
    clearTimeout(this.timer)
    if (this.head?.checks === true) this.timer = setTimeout(() => void this.run(), STILL_MS)
  }

  private async run(): Promise<void> {
    const now = performance.now()
    if (this.drawn.held || (now - this.changed < STILL_MS && now - this.since < LONGEST_MS)) return this.wait()
    const turn = this.turn
    const look = await lookAt(this.drawn, () => this.head!.doc)
    if (turn !== this.turn || look === undefined) return
    this.sent = { doc: look.doc, at: performance.now() }
    this.tell({ t: 'input', input: { kind: 'check', look } })
  }
}
