/** Longest a resume may run: a stop and the wait for the session to show up again, 30 s each. */
const RUNNING_MS = 3 * 60_000
/** How long a resumed session may take to get its process after the resume returned. */
const ARMED_MS = 60_000
/** How long a resumed session counts as mid-turn while the daemon has not shown its turn yet: it lagged 8–20 s (BTN-307). */
const TURN_MS = 45_000

interface Turn {
  until: number
  armed: boolean
  /** The question the session showed when the resume began: a different one means the new turn has ended on it. */
  ask: string | null
  /** The resume brings up a new process; absent — the message may still go into the live one. */
  starting?: true
}

/**
 * Sessions the chain is resuming (a reply, a limit resume). The service stops the session first and the daemon
 * respawns it, so for several seconds `claude agents` calls it stopped and then working with no process: a held
 * session is shown working rather than finished until it is live again after the resume.
 *
 * Its status lags longer still: a resumed session counts as mid-turn (`turning`) until the daemon shows it working,
 * so a message sent in that window goes the way of a working session's instead of stopping it again (invariant 1).
 */
export class ResumeHolds {
  private readonly holds = new Map<string, { until: number; armed: boolean }>()
  private readonly turns = new Map<string, Turn>()
  /** By a copy's id, the session its resume copied; kept while the service runs. */
  private readonly copies = new Map<string, string>()

  /** `onStart` — a session began to start (`starts`). */
  constructor(private readonly now: () => number = Date.now, private readonly onStart: () => void = () => {}) {}

  /** The session `sessionId` is a resume's copy of (EKR-238); `undefined` — it is no copy, or was made before this start. */
  copyOf(sessionId: string): string | undefined {
    return this.copies.get(sessionId)
  }

  /** The task's session is `next` where it was `before`: while `before` is being resumed, that is its copy, seen before the resume returned. */
  follow(before: string, next: string): void {
    const hold = this.holds.get(before)
    if (next !== before && hold !== undefined && !hold.armed && this.now() <= hold.until) this.copies.set(next, before)
  }

  async during(sessionId: string, resume: () => Promise<string>, ask: string | null = null): Promise<string> {
    this.holds.set(sessionId, { until: this.now() + RUNNING_MS, armed: false })
    this.turns.set(sessionId, { until: this.now() + RUNNING_MS, armed: false, ask })
    try {
      const resumed = await resume()
      if (resumed === sessionId) this.holds.set(sessionId, { until: this.now() + ARMED_MS, armed: true })
      else {
        this.holds.delete(sessionId)
        this.copies.set(resumed, sessionId)
      }
      const starting = this.turns.get(sessionId)?.starting
      this.turns.delete(sessionId)
      this.turns.set(resumed, { until: this.now() + TURN_MS, armed: true, ask, ...(starting && { starting }) })
      return resumed
    } catch (error) {
      this.holds.delete(sessionId)
      this.turns.delete(sessionId)
      throw error
    }
  }

  /** The resume under way (`during`) did not reach a live process: the session gets a new one, its old one stopped now. */
  starts(sessionId: string): void {
    const turn = this.turns.get(sessionId)
    if (turn === undefined) return
    turn.starting = true
    this.onStart()
  }

  /** Whether the session gets a new process, from the stop of the old one until the turn it was resumed for is seen (`turning`). */
  starting(sessionId: string, ask: string | null): boolean {
    return this.turning(sessionId, ask) && this.turns.get(sessionId)?.starting === true
  }

  held(sessionId: string): boolean {
    const hold = this.holds.get(sessionId)
    return hold !== undefined && this.now() <= hold.until
  }

  /** Whether the session counts as mid-turn after its resume whatever its status says; `ask` — the question it shows now. */
  turning(sessionId: string, ask: string | null): boolean {
    const turn = this.turns.get(sessionId)
    if (turn === undefined || this.now() > turn.until) return false
    return ask === null || ask === turn.ask
  }

  /** Whether `ask` came from the turn a resume is bringing up: a held session showed another question, or none, when it began. */
  asksAnew(sessionId: string, ask: string): boolean {
    return this.held(sessionId) && ask !== (this.turns.get(sessionId)?.ask ?? null)
  }

  /** Drops the holds of sessions live again after their resume, the turns the daemon shows working, and the expired ones. */
  sweep(live: (sessionId: string) => boolean, working: (sessionId: string) => boolean = () => false): void {
    for (const [sessionId, hold] of this.holds) {
      if (this.now() > hold.until || (hold.armed && live(sessionId))) this.holds.delete(sessionId)
    }
    for (const [sessionId, turn] of this.turns) {
      if (this.now() > turn.until || (turn.armed && working(sessionId))) this.turns.delete(sessionId)
    }
  }
}
