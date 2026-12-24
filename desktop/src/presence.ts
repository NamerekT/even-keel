import { HERE_MS, type AppPresence } from '../../src/browser/app-call.js'

/** How often a person at work is told of again. */
const ACTIVE_MS = 60_000

export interface PresenceDeps {
  /** Since the last touch of the computer's mouse or keyboard. */
  idleMs(): number
  /** A window of the app is the one in front. */
  front(): boolean
  say(presence: AppPresence): void
  now?(): number
}

/** Tells the hub whether the person is at the app (`docs/browser/app.md`, "Where a tab opens"): only what changes the answer. */
export class Presence {
  private readonly open = new Map<unknown, readonly string[]>()
  private locked = false
  private told = ''
  private at = 0

  constructor(private readonly deps: PresenceDeps) {}

  /** The chats open on a page of the hub, as `chatKey`; `null` — the page is no more. */
  chats(page: unknown, open: readonly string[] | null): void {
    if (open === null) this.open.delete(page)
    else this.open.set(page, open)
    this.look()
  }

  /** The computer is locked or asleep, or no longer. */
  lock(on: boolean): void {
    this.locked = on
    this.look()
  }

  /** Something may have changed; also to be called every few seconds: the system tells of no touch of the mouse. */
  look(): void {
    const { deps, locked } = this
    const now = (deps.now ?? Date.now)()
    const presence: AppPresence = { locked, front: deps.front(), idleMs: deps.idleMs(), chats: [...new Set([...this.open.values()].flat())] }
    const here = presence.idleMs < HERE_MS
    const key = JSON.stringify([locked, presence.front, here, presence.chats])
    if (key === this.told && !(here && now - this.at >= ACTIVE_MS)) return
    this.told = key
    this.at = now
    deps.say(presence)
  }

  /** The hub knows nothing yet. */
  again(): void {
    this.told = ''
    this.look()
  }
}
