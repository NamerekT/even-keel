import { loadExperiments, type Source } from './load.js'
import type { Batch } from './parse.js'

// The CLI's A/B experiment ids (`atis-latch`, BTN-2166). New reads parse them with everything else; transcripts read
// before that are read once more for them alone. Bump to read every transcript again after their parsing changes.
export const EXPERIMENTS_VERSION = '1'
export const EXPERIMENTS_MARK = 'experiments_backfill'

export interface ExperimentsBackfill {
  /** The version the backfill last finished at, null before any. */
  done(): Promise<string | null>
  finish(version: string): Promise<void>
  write(batch: Batch): Promise<void>
}

/**
 * Reads every transcript for experiment ids unless the mark is the current version; `false` — nothing to do. A file that
 * fails is logged and skipped; an error of `write` (the hub away) stops the backfill before the mark, for the next run.
 */
export async function backfillExperiments(sources: Source[], store: ExperimentsBackfill, chunkBytes: number, log: (line: string) => void): Promise<boolean> {
  if ((await store.done()) === EXPERIMENTS_VERSION) return false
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
      lines += await loadExperiments(source.path, write, { account: source.account, launches: new Map() }, chunkBytes)
    } catch (error) {
      if (failed !== undefined) throw failed
      log(`tally: experiments backfill ${source.path}: ${(error as Error).message}`)
    }
  }
  await store.finish(EXPERIMENTS_VERSION)
  log(`tally: experiments backfill read ${sources.length} files, ${lines} lines, ${((Date.now() - started) / 1000).toFixed(1)} s`)
  return true
}
