import { TallyDb } from '../../tally/src/db.js'
import type { LimitAccounts } from '../../tally/src/limit-accounts.js'
import { refreshWords } from '../../tally/src/stored.js'
import type { ReaderSettings } from './model.js'
import { TALLY_SCHEMA_VERSION } from './tally-schema.js'

export interface SharesRefreshOptions {
  /** The hub's writer; `null` — the hub collects nothing. */
  writer: () => Promise<ReaderSettings | null>
  log: (line: string) => void
  /** Whose limit the accounts that share one spend, as the hub knows it now (BTN-2415, BTN-2419); absent — the links kept stay. */
  accounts?: () => LimitAccounts
  /** From the end of one refresh to the start of the next. */
  pauseMs?: number
  now?: () => number
  /** One refresh; the default connects the writer and refreshes the stored prices and limit shares. */
  once?: () => Promise<void>
}

const PAUSE_MS = 5 * 60_000

/**
 * The one refresh of the stored limit shares (BTN-2150, `docs/tally/cost.md`, "The stored shares"): the collector's
 * runs and the machines' posts ask for it, and it starts no sooner than the pause after the last one ended. A call
 * while it waits joins the wait; a call while it runs asks for one more after it. What changed is queued in the
 * database, so a refresh waiting when the service stops is done by the next one.
 */
export class SharesRefresh {
  private readonly pauseMs: number
  private readonly now: () => number
  private readonly once: () => Promise<void>
  private running: Promise<void> | undefined
  private timer: ReturnType<typeof setTimeout> | undefined
  private again = false
  private lastEnd = Number.NEGATIVE_INFINITY

  constructor(private readonly options: SharesRefreshOptions) {
    this.pauseMs = options.pauseMs ?? PAUSE_MS
    this.now = options.now ?? Date.now
    this.once = options.once ?? (() => this.refresh())
  }

  soon(): void {
    if (this.running !== undefined) {
      this.again = true
      return
    }
    if (this.timer !== undefined) return
    const wait = this.lastEnd + this.pauseMs - this.now()
    if (wait <= 0) {
      this.start()
      return
    }
    this.timer = setTimeout(() => {
      this.timer = undefined
      this.start()
    }, wait)
    this.timer.unref?.()
  }

  /** Resolves once the refresh running now, if any, is over (tests). */
  async settled(): Promise<void> {
    await this.running
  }

  private start(): void {
    this.running = this.once().finally(() => {
      this.lastEnd = this.now()
      this.running = undefined
      if (this.again) {
        this.again = false
        this.soon()
      }
    })
  }

  private async refresh(): Promise<void> {
    let db: TallyDb | undefined
    try {
      const settings = await this.options.writer()
      if (settings === null) return
      db = await TallyDb.connect(settings)
      // The hub's own run migrates first: an older database has no queues, a newer one is not this build's to write.
      if ((await db.version()) !== TALLY_SCHEMA_VERSION) return
      const started = performance.now()
      if (this.options.accounts !== undefined) await db.syncLimitAccounts(this.options.accounts())
      const refreshed = await db.refreshStored()
      if (refreshed.intervals > 0 || refreshed.prices.changed > 0) {
        this.options.log(`tally: stored ${refreshWords(refreshed, (performance.now() - started) / 1000)}`)
      }
    } catch (error) {
      this.options.log(`tally: the stored limit shares were not refreshed: ${(error as Error).message}`)
    } finally {
      await db?.close().catch(() => {})
    }
  }
}
