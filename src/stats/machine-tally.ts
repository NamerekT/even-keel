import { TallyDb } from '../../tally/src/db.js'
import { isMachineRows } from '../../tally/src/machine-rows.js'
import type { TallyAnswer } from '../link/protocol.js'
import type { ReaderSettings } from './model.js'
import { TALLY_SCHEMA_VERSION } from './tally-schema.js'

export interface MachineTallyOptions {
  /** The database the hub collects into, read at each post: the service is made anew when stats are switched. */
  writer: () => Promise<ReaderSettings | null>
  log: (line: string) => void
  /**
   * A post changed stored prices: the stored attribution (BTN-2039) and the limit shares (BTN-2150) are the reader's to
   * refresh.
   */
  written?: () => void
}

/**
 * The hub's end of a machine's Tally rows (BTN-1280, `docs/tally.md`, "Machines elsewhere"): written one post at a
 * time, outside the collector's lock, since the rows go by their keys. Not taken while the hub collects nothing or
 * its database is of another schema than this build's: the hub's own run migrates it first. The prices of the rows
 * are stored at once (cheap: only the queued rows); the limit shares wait for the service's one refresh.
 */
export class MachineTally {
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly options: MachineTallyOptions) {}

  take(machine: string, rows: unknown): Promise<TallyAnswer> {
    const next = this.queue.then(() => this.write(machine, rows))
    this.queue = next.catch(() => {})
    return next
  }

  /** Resolves once the posts taken so far are written. */
  async settled(): Promise<void> {
    await this.queue
  }

  private async write(machine: string, rows: unknown): Promise<TallyAnswer> {
    const { log } = this.options
    if (!isMachineRows(rows)) {
      log(`tally: machine ${machine} sent rows of another shape; not written`)
      return { taken: false }
    }
    const settings = await this.options.writer()
    if (settings === null) return { taken: false }
    let db: TallyDb | undefined
    try {
      db = await TallyDb.connect(settings)
      const version = await db.version()
      if (version !== TALLY_SCHEMA_VERSION) return { taken: false }
      await db.writeMachine(machine, rows)
      let changed = rows.messages.length > 0
      try {
        changed = (await db.syncStoredPrices()).changed > 0
      } catch (error) {
        log(`tally: the prices of machine ${machine}'s rows were not stored: ${(error as Error).message}`)
      }
      if (changed) this.options.written?.()
      return { taken: true }
    } catch (error) {
      log(`tally: the rows of machine ${machine} were not written: ${(error as Error).message}`)
      return { taken: false }
    } finally {
      await db?.close().catch(() => {})
    }
  }
}
