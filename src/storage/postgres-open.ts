import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { fail, notice, NoticeError, noticeWithCause } from '../notice/notice.js'
import { holdFolder } from './claim.js'
import { insertRows, rowsOf, tablesOf, type Rows } from './copy.js'
import { createSchema, databaseVersion, DATABASE_VERSION, migrateDatabase, refuseNewer, SQLITE_VERSIONS, STEPS, type BeforeSteps } from './database.js'
import { noteMove } from './move.js'
import { databaseDirOf, databaseExists, DatabaseHeldError, dataDirOf, type StateDatabase } from './owner.js'
import { serverName, ServerWaitError, type ServerSettings } from './postgres-client.js'
import { serverVersion } from './postgres-read.js'
import { ConnectionLostError, LockHeldError, PostgresDatabase, type PostgresOptions } from './postgres.js'
import { keepPrivate } from './private.js'
import { dropStateValue, setStateValue, stateValue, type StateName } from './service-state.js'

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
  // The page asked to move the folder into this database at this start (BTN-2163): whatever stops the move sends the
  // service back to the folder rather than waiting.
  let marked: Promise<boolean> | undefined
  const moveAsked = () => (marked ??= databaseExists(dir) ? folderValue(dir, 'storage.moveTo').then((value) => value === serverName(settings)) : Promise.resolve(false))
  const unlessAsked = async (error: unknown) => ((await moveAsked()) ? moveFailed(settings, error) : error)
  // Until the token is written nothing of the database is remembered here: whoever wrote meanwhile, the open just fails.
  let opened = false
  const db = await PostgresDatabase.open(settings, {
    log,
    fenced: (error) => {
      if (opened) fenced(error)
    },
    own: async (tx) => !opened || (await stateValue(tx, 'storage.owner')) === token,
    ...options.timing,
  }).catch(async (error: unknown) => {
    throw await unlessAsked(error)
  })
  let release = async () => {}
  try {
    const version = await serverVersion(db, db.server).catch(async (error: unknown) => {
      throw await unlessAsked(error)
    })
    if (version !== 0 && (await moveAsked())) throw moveFailed(settings, fail('storage.serverNotEmpty', { server: db.server }))
    const onDisk = databaseExists(dir) ? dir : options.oldFiles.map((name) => join(stateDir, name)).find((file) => existsSync(file))
    if (version === 0 && onDisk !== undefined) {
      // Nothing runs yet, so nothing is written past the copy.
      if (await moveAsked()) {
        await db.close()
        return await moveAndOpen(options)
      }
      throw new ServerWaitError(notice('storage.notTransferred', { server: db.server, file: onDisk }))
    }
    keepPrivate(dir)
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

/** The move the page asked for failed at the start: the service goes back to the folder (`src/start.ts`). */
export class MoveFailedError extends NoticeError {}

async function moveAndOpen(options: ServerOpenOptions): Promise<StateDatabase> {
  const { stateDir, settings, log } = options
  try {
    const { server, tables } = await transferToServer({ stateDir, settings, log })
    log(`storage: moved the state into ${server} as the page asked: ${Object.values(tables).reduce((sum, count) => sum + count, 0)} rows in ${Object.keys(tables).length} tables`)
    noteMove(notice('storage.moved', { server }))
  } catch (error) {
    throw moveFailed(settings, error)
  }
  return openServerDatabase(options)
}

const moveFailed = (settings: ServerSettings, error: unknown) =>
  new MoveFailedError(notice('storage.moveFailed', { server: serverName(settings) }, { cause: noticeWithCause(error) }), { cause: error })

/** A value of `service_state` in the folder's database, read with the folder held; `undefined` — not there. */
export async function folderValue(dir: string, name: StateName): Promise<unknown> {
  if (!databaseExists(dir)) return undefined
  const held = await holdFolder(dir)
  if (!('release' in held)) throw new DatabaseHeldError(dir, held)
  try {
    const db = await PGlite.create({ dataDir: dataDirOf(dir) })
    try {
      return await stateValue(db, name).catch(() => undefined)
    } finally {
      await db.close()
    }
  } finally {
    await held.release()
  }
}

export interface Transferred {
  server: string
  version: number
  /** The rows of each table. */
  tables: Record<string, number>
}

/**
 * Copies the PGlite folder of the state folder into the empty database, in one transaction, and leaves its rows as they
 * are; it only marks the folder moved (`storage.movedTo`), so the blocked page does not offer going back to a stale
 * copy. The folder must be free: the service is stopped, or waits on `storage.notTransferred`.
 */
export async function transferToServer(options: { stateDir: string; settings: ServerSettings; log: (line: string) => void; lockWaitMs?: number }): Promise<Transferred> {
  const dir = databaseDirOf(options.stateDir)
  if (!databaseExists(dir)) throw fail('storage.nothingToTransfer', { file: dir })
  const held = await holdFolder(dir)
  if (!('release' in held)) throw new DatabaseHeldError(dir, held)
  try {
    const source = await PGlite.create({ dataDir: dataDirOf(dir) })
    try {
      const version = await databaseVersion(source)
      refuseNewer(dir, version, DATABASE_VERSION)
      const moved = await fillServer(withoutMarks(await rowsOf(source)), version, options)
      try {
        await setStateValue(source, 'storage.movedTo', moved.server)
        await dropStateValue(source, 'storage.moveTo')
      } catch (error) {
        options.log(`storage: the state is moved, but ${dir} is not marked so: ${error instanceof Error ? error.message : String(error)}`)
      }
      return moved
    } finally {
      await source.close()
    }
  } finally {
    await held.release()
  }
}

const MARKS: readonly string[] = ['storage.moveTo', 'storage.movedTo'] satisfies StateName[]

/** The folder's own marks stay in the folder. */
function withoutMarks(rows: Rows): Rows {
  const state = rows.service_state
  return state === undefined ? rows : { ...rows, service_state: state.filter((row) => !MARKS.includes(row.name as string)) }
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
