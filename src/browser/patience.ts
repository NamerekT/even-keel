import { BrowserRefused } from './engine.js'
import type { Guard } from './gate.js'
import { reasonOf } from './steps.js'

/** How long a call waits for a person before it answers "still waiting"; the plugin's timeout is above it. */
export const CONSENT_WAIT_MS = 10 * 60_000

/** The call goes on without its answer: the same call made again gets it. */
export class StillWaiting extends BrowserRefused {
  constructor() {
    super('Still waiting for the person: to allow it on the page of Even Keel, or to be done in this tab themselves. Call it again with the same arguments: nothing is done twice, the call goes on from where it is.')
  }
}

/** What an earlier call of the tab came to, told to the next one: `said` holds the page's text, so it is given as data. */
export class EarlierAnswer extends BrowserRefused {
  constructor(readonly said: string) {
    super('This call was not done: an earlier one of this tab, which waited for the person, is over only now. Its answer is below; make this call again if it is still needed.')
  }
}

export interface Call {
  /** The tool and its arguments: a call repeated word for word is the same call. */
  what: string
  /** When it came: a call that waited for its turn has waited already. */
  since: number
  /** Its answer in words, where it did something; none — a look, whose answer nobody needs later. */
  told?: (value: never) => string
}

interface Parked extends Call {
  work: Promise<unknown>
}

/**
 * Calls that wait for a person longer than a CLI waits for a call (BTN-2209, `docs/browser/consent.md`): the work stays
 * with its tab, and its answer goes to the next call instead of being lost.
 */
export class Patience<Tab extends { guard: Guard }> {
  private readonly parked = new WeakMap<Tab, Parked>()

  constructor(private readonly waitMs = CONSENT_WAIT_MS) {}

  async run<T>(tab: Tab, call: Call, work: () => Promise<T>): Promise<T> {
    const before = this.parked.get(tab)
    if (before !== undefined) {
      if (!(await this.over(before.work, tab.guard, call.since))) throw new StillWaiting()
      this.parked.delete(tab)
      if (before.what === call.what) return before.work as Promise<T>
      if (before.told !== undefined) {
        // As the server answers a failure: what the library says may hold a typed text.
        throw new EarlierAnswer(await before.work.then(before.told as (value: unknown) => string, (error: unknown) => (error instanceof BrowserRefused ? error.message : reasonOf(error))))
      }
    }
    const mine = work()
    if (await this.over(mine, tab.guard, call.since)) return mine
    this.parked.set(tab, { ...call, work: mine })
    throw new StillWaiting()
  }

  /** Whether the work ended; `false` — a person has not answered in the time of the call. */
  private async over(work: Promise<unknown>, guard: Guard, since: number): Promise<boolean> {
    const ended = work.then(() => true, () => true)
    for (;;) {
      if (!guard.held && (await Promise.race([ended, guard.whenHeld().then(() => false)]))) return true
      let timer: NodeJS.Timeout | undefined
      const late = new Promise<undefined>((resolve) => (timer = setTimeout(() => resolve(undefined), Math.max(since + this.waitMs - Date.now(), 0))))
      const now = await Promise.race([ended, guard.whenFree().then(() => false), late]).finally(() => clearTimeout(timer))
      if (now !== false) return now === true
    }
  }
}
