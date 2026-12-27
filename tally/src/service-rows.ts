import { loadServiceRows, type Source } from './load.js'
import type { Batch } from './parse.js'

// The CLI's service rows without a uuid: A/B experiment ids (`atis-latch`, BTN-2166, version 1), prompt shapes
// (`api-request-shape`, BTN-2167, version 2), request parameters (`api-request`, BTN-2168, version 3), the CLI's
// session totals (`cost-state`, BTN-2169, version 4) and, though they come from tool calls and results, the web searches
// (`searchCount`, BTN-2173, version 5) and the files shell calls changed (BTN-2593, version 6). New reads parse them with
// everything else; transcripts read before that are read once more for them alone. Bump to read every transcript again
// after their parsing changes. The mark keeps the name it got with the experiment ids.
export const SERVICE_ROWS_VERSION = '6'
export const SERVICE_ROWS_MARK = 'experiments_backfill'

export interface ServiceRowsBackfill {
  /** The version the backfill last finished at, null before any. */
  done(): Promise<string | null>
  finish(version: string): Promise<void>
  write(batch: Batch): Promise<void>
}

/**
 * Reads every transcript for its service rows unless the mark is the current version; `false` — nothing to do. A file that
 * fails is logged and skipped; an error of `write` (the hub away) stops the backfill before the mark, for the next run.
 */
export async function backfillServiceRows(sources: Source[], store: ServiceRowsBackfill, chunkBytes: number, log: (line: string) => void): Promise<boolean> {
  if ((await store.done()) === SERVICE_ROWS_VERSION) return false
  const started = Date.now()
  let lines = 0
  for (const source of sources) {
    let failed: Error | undefined
    const write = async (batch: Batch) => {
      try {
        await store.write(batch)
      } catch (error) {
        failed = error as Error
        throw error
      }
    }
    try {
      lines += await loadServiceRows(source.path, write, { account: source.account, launches: new Map() }, chunkBytes)
    } catch (error) {
      if (failed !== undefined) throw failed
      log(`tally: service rows backfill ${source.path}: ${(error as Error).message}`)
    }
  }
  await store.finish(SERVICE_ROWS_VERSION)
  log(`tally: service rows backfill read ${sources.length} files, ${lines} lines, ${((Date.now() - started) / 1000).toFixed(1)} s`)
  return true
}
