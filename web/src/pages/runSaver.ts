import { noticeOf, type Notice } from '../../../src/notice/notice.js'
import type { TaskRun } from '../../../src/sessions/runs.js'
import { runChange, withPicks, type RunPicks } from './runPick.js'

/**
 * How long after the last press the picks are sent. While one machine is unticked and another ticked the task would be
 * free for any machine, and the chain could give it away.
 */
export const RUN_SETTLE_MS = 1_000
/** How long "saved" stands after a write landed. */
export const RUN_SAVED_MS = 2_000

export interface RunSaverView {
  /** The last write landed a moment ago. */
  saved: boolean
  sending: boolean
  /** Why the picks on the screen are not saved. */
  failure: Notice | null
}

interface Deps {
  /** The task's run as the page's state has it now. */
  saved: () => TaskRun | null | undefined
  /** The `task/run` command: done once the state carries it. */
  write: (run: TaskRun) => Promise<void>
  landed: () => void
  /** A pick was not saved and its card is gone. */
  lost: (failure: Notice) => void
}

/**
 * The picks of one task's "Launch" on their way to the server (BTN-2511): presses fold into one write, a refused one
 * stays with its reason. It outlives its card, whose closing sends what waits (`leave`).
 */
export class RunSaver {
  private picks: RunPicks | null = null
  /** The picks of the latest write, by identity. */
  private sent: RunPicks | null = null
  private flights = 0
  /** A write to make once the one under way is over. */
  private due = false
  /** A write went since the picks began, so the saved run the page holds may be older than it. */
  private wrote = false
  private left = false
  private saved = false
  private failure: Notice | null = null
  private settling: ReturnType<typeof setTimeout> | undefined
  private showing: ReturnType<typeof setTimeout> | undefined
  private current: RunSaverView = { saved: false, sending: false, failure: null }
  private readonly listeners = new Set<() => void>()

  constructor(private readonly deps: Deps) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  view = (): RunSaverView => this.current

  /** The run the card shows: the saved one with the picks not saved yet over it. */
  shown(): TaskRun {
    return withPicks(this.deps.saved(), this.picks)
  }

  pick(part: RunPicks): void {
    this.picks = { ...this.picks, ...part }
    this.failure = null
    this.saved = false
    clearTimeout(this.settling)
    this.settling = setTimeout(() => this.flush(), RUN_SETTLE_MS)
    this.changed()
  }

  /** Sends what waits now; after the write under way, if there is one. */
  flush(): void {
    this.send(false)
  }

  /** The page is going away: nothing may run after it, so the write under way is not waited for. */
  hide(): void {
    this.send(true)
  }

  enter(): void {
    this.left = false
  }

  /** The card closed or turned to another task. */
  leave(): void {
    this.left = true
    this.flush()
  }

  private send(now: boolean): void {
    clearTimeout(this.settling)
    if (this.picks === null) return
    if (this.flights > 0) {
      if (this.picks === this.sent) return
      if (!now) {
        this.due = true
        return
      }
    }
    const run = this.shown()
    if (!this.wrote && runChange(this.deps.saved(), run) === null) {
      this.settled()
      this.changed()
      return
    }
    void this.write(this.picks, run)
  }

  private async write(picks: RunPicks, run: TaskRun): Promise<void> {
    this.sent = picks
    this.wrote = true
    this.flights++
    this.changed()
    let refused: Notice | null = null
    try {
      await this.deps.write(run)
    } catch (reason) {
      refused = noticeOf(reason)
    }
    this.flights--
    // Picks made meanwhile hold these too: their own write tells how it ended.
    if (this.picks === picks) {
      if (refused === null) this.settled(true)
      else {
        this.failure = refused
        if (this.left) this.deps.lost(refused)
      }
    }
    if (refused === null) this.deps.landed()
    if (this.due && this.flights === 0) {
      this.due = false
      this.flush()
    }
    this.changed()
  }

  private settled(saved = false): void {
    this.picks = null
    this.wrote = false
    this.failure = null
    if (!saved) return
    this.saved = true
    clearTimeout(this.showing)
    this.showing = setTimeout(() => {
      this.saved = false
      this.changed()
    }, RUN_SAVED_MS)
  }

  private changed(): void {
    this.current = { saved: this.saved, sending: this.flights > 0, failure: this.failure }
    for (const listener of this.listeners) listener()
  }
}
