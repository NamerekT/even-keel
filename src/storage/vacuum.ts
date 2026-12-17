import { PGlite } from '@electric-sql/pglite'
import type { Database } from './database.js'

// PGlite is one session without autovacuum workers: nothing reclaims the rows an update or a delete leaves dead
// unless the owner asks (BTN-952, `docs/storage/database.md`, "Vacuum"). A Postgres server vacuums itself: nothing is
// run there (BTN-2161).

/** How often the running service vacuums the state database. */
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
 * about a second on a bloated database: for the start, before the service reads anything.
 */
export async function compactDatabase(db: Database, log: Log = console.warn): Promise<void> {
  const from = performance.now()
  if (await run(db, ['vacuum full', 'analyze'], log)) log(`storage: the database was compacted in ${Math.round(performance.now() - from)} ms`)
}
