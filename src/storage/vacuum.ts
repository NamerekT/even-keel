import { PGlite } from '@electric-sql/pglite'
import type { Database } from './database.js'

// PGlite is one session without autovacuum workers: nothing reclaims the rows an update or a delete leaves dead
// unless the owner asks (BTN-952, `docs/storage/database.md`, "Vacuum"). A Postgres server vacuums itself: nothing is
// run there (BTN-2161).

/** How often a running process vacuums a database it owns. */
export const VACUUM_EVERY_MS = 60 * 60_000

type Log = (line: string) => void

async function run(db: Database, statements: string[], log: Log): Promise<boolean> {
  if (!(db instanceof PGlite)) return false
  try {
    // One statement a call: `VACUUM` refuses to run inside the transaction a multi-statement `exec` is.
    for (const sql of statements) await db.exec(sql)
    return true
  } catch (error) {
    log(`storage: the vacuum failed: ${error instanceof Error ? error.message : String(error)}`)
    return false
  }
}

/** Makes the dead rows of every table reusable; the files do not shrink. For the running service: tens of ms. */
export async function vacuumDatabase(db: Database, log: Log = console.warn): Promise<void> {
  await run(db, ['vacuum'], log)
}

/**
 * Rewrites every table without its dead rows and counts the live ones for the planner. It locks each table and takes
 * a second or two even on gigabytes of dead rows: for the start, before anything reads the database. `what` names it in the log.
 */
export async function compactDatabase(db: Database, log: Log = console.warn, what = 'the database'): Promise<void> {
  const from = performance.now()
  const before = await databaseBytes(db)
  if (!(await run(db, ['vacuum full', 'analyze'], log))) return
  const after = await databaseBytes(db)
  const size = before === null || after === null ? '' : `, ${megabytes(before)} → ${megabytes(after)}`
  log(`storage: ${what} was compacted in ${Math.round(performance.now() - from)} ms${size}`)
}

const megabytes = (bytes: number): string => `${(bytes / 1e6).toFixed(1)} MB`

/** The size of the database's files without the write-ahead log; `null` — a Postgres server, or it could not be read. */
export async function databaseBytes(db: Database): Promise<number | null> {
  if (!(db instanceof PGlite)) return null
  try {
    const { rows } = await db.query<{ bytes: string }>('select pg_database_size(current_database()) as bytes')
    return Number(rows[0]!.bytes)
  } catch {
    return null
  }
}
