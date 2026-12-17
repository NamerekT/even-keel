import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { fail, notice } from '../notice/notice.js'
import { holdFolder } from './claim.js'
import { insertRows, rowsOf, tablesOf, type Rows } from './copy.js'
import { createSchema, databaseVersion, DATABASE_VERSION, migrateDatabase, refuseNewer, SQLITE_VERSIONS, STEPS, type BeforeSteps } from './database.js'
import { databaseDirOf, databaseExists, DatabaseHeldError, dataDirOf, type StateDatabase } from './owner.js'
import { ServerWaitError, type ServerSettings } from './postgres-client.js'
import { serverVersion } from './postgres-read.js'
import { ConnectionLostError, LockHeldError, PostgresDatabase, type PostgresOptions } from './postgres.js'
import { setStateValue, stateValue } from './service-state.js'

// The state database in a Postgres, opened by its one owner, and the move of a PGlite folder into it (BTN-2161).
// `docs/storage/postgres.md`.

export interface ServerOpenOptions extends Pick<PostgresOptions, 'log' | 'fenced'> {
  stateDir: string
  settings: ServerSettings
  /** The names of v0.1 files in the state folder that only an import into a PGlite folder reads. */
  oldFiles: readonly string[]
  beforeSteps?: BeforeSteps
  timing?: Pick<PostgresOptions, 'retryMs' | 'stopGraceMs' | 'probeAfterMs'>
}

/**
 * Takes the database's lock and the state folder, which keeps the attachments and the memory, and brings the schema up.
 * An empty database next to a state on disk is refused: the service would start as a new one.
 */
export async function openServerDatabase(options: ServerOpenOptions): Promise<StateDatabase> {
  const { stateDir, settings, log, fenced } = options
  const dir = databaseDirOf(stateDir)
  const token = randomUUID()
  // Until the token is written nothing of the database is remembered here: whoever wrote meanwhile, the open just fails.
  let opened = false
  const db = await PostgresDatabase.open(settings, {
    log,
    fenced: (error) => {
      if (opened) fenced(error)
    },
    own: async (tx) => !opened || (await stateValue(tx, 'storage.owner')) === token,
    ...options.timing,
  })
  let release = async () => {}
  try {
    const version = await serverVersion(db, db.server)
    const onDisk = databaseExists(dir) ? dir : options.oldFiles.map((name) => join(stateDir, name)).find((file) => existsSync(file))
    if (version === 0 && onDisk !== undefined) throw new ServerWaitError(notice('storage.notTransferred', { server: db.server, file: onDisk }))
    const held = await holdFolder(dir)
    if (!('release' in held)) throw new DatabaseHeldError(dir, held)
    release = () => held.release()
    await migrateDatabase(db, db.server, STEPS, options.beforeSteps)
    if (version === 0 && existsSync(join(stateDir, 'account.json'))) {
      await db.query("insert into service_state (name, value) values ('accounts.adoptLegacy', 'true') on conflict do nothing")
    }
    await setStateValue(db, 'storage.owner', token)
    opened = true
    log(`storage: the state is in the database ${db.server}${databaseExists(dir) ? `; ${dataDirOf(dir)} is kept and not read` : ''}`)
  } catch (error) {
    await db.close()
    await release()
    if (error instanceof ConnectionLostError) throw new ServerWaitError(notice('storage.serverUnreachable', { server: db.server }), { cause: error })
    throw error
  }
  return {
    db,
    link: { view: () => db.view(), onChange: (listener) => db.onLink(listener) },
    stopping: () => db.stopping(),
    close: async () => {
      await db.close()
      await release()
    },
  }
}

export interface Transferred {
  server: string
  version: number
  /** The rows of each table. */
  tables: Record<string, number>
}

/**
 * Copies the PGlite folder of the state folder into the empty database, in one transaction, and leaves the folder as it
 * is. The folder must be free: the service is stopped, or waits on `storage.notTransferred`.
 */
export async function transferToServer(options: { stateDir: string; settings: ServerSettings; log: (line: string) => void; lockWaitMs?: number }): Promise<Transferred> {
  const dir = databaseDirOf(options.stateDir)
  if (!databaseExists(dir)) throw fail('storage.nothingToTransfer', { file: dir })
  const held = await holdFolder(dir)
  if (!('release' in held)) throw new DatabaseHeldError(dir, held)
  try {
    const source = await PGlite.create({ dataDir: dataDirOf(dir) })
    let version: number
    let rows: Rows
    try {
      version = await databaseVersion(source)
      refuseNewer(dir, version, DATABASE_VERSION)
      rows = await rowsOf(source)
    } finally {
      await source.close()
    }
    return await fillServer(rows, version, options)
  } finally {
    await held.release()
  }
}

/** Writes the rows of a database of schema `version` into the empty database of the server: all of them or nothing. */
export async function fillServer(rows: Rows, version: number, options: { settings: ServerSettings; log: (line: string) => void; lockWaitMs?: number }): Promise<Transferred> {
  const db = await unlocked(options)
  try {
    // A database that is not empty is refused whatever it holds; someone else's says whose table it met.
    if ((await serverVersion(db, db.server)) !== 0) throw fail('storage.serverNotEmpty', { server: db.server })
    const tables = await db.transaction(async (tx) => {
      await createSchema(tx, STEPS.slice(0, version - SQLITE_VERSIONS))
      await insertRows(tx, rows)
      const counted: Record<string, number> = {}
      for (const name of await tablesOf(tx)) {
        const found = await tx.query<{ count: number }>(`select count(*)::int as count from "${name}"`)
        counted[name] = found.rows[0]!.count
        const expected = rows[name]?.length ?? 0
        if (counted[name] !== expected) throw new Error(`storage: ${name} got ${counted[name]} rows of ${expected}; nothing was moved`)
      }
      return counted
    })
    return { server: db.server, version, tables }
  } finally {
    await db.close()
  }
}

/** The lock of a hub that waits on the same database is taken and let go every few seconds: it is waited for. */
async function unlocked({ settings, log, lockWaitMs = 30_000 }: { settings: ServerSettings; log: (line: string) => void; lockWaitMs?: number }): Promise<PostgresDatabase> {
  const deadline = Date.now() + lockWaitMs
  for (;;) {
    try {
      return await PostgresDatabase.open(settings, { log, fenced: () => {} })
    } catch (error) {
      if (!(error instanceof LockHeldError) || Date.now() > deadline) throw error
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
  }
}
