import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { newTestDatabase, onServer, relayTo, TEST_POSTGRES, type TestDatabase } from '../../test/postgres-server.js'
import { loadChainState } from '../chain/store.js'
import { noticeOf } from '../notice/notice.js'
import { rowsOf } from './copy.js'
import { ABC, fixture, schemaOf } from './database.fixture.js'
import { DATABASE_VERSION, databaseVersion, openDatabase, STEPS, type Database } from './database.js'
import { databaseDirOf, dataDirOf, openStateDatabase, readStateDatabase, type StateDatabase } from './owner.js'
import { serverName, ServerWaitError } from './postgres-client.js'
import { fillServer, folderValue, MoveFailedError, openServerDatabase, transferToServer, type ServerOpenOptions } from './postgres-open.js'
import { PostgresDatabase } from './postgres.js'
import { copyOfSaved, savedRows, saveRowsBeforeSteps } from './saved-rows.js'
import { setStateValue, stateValue } from './service-state.js'
import { prepareDatabase, STATE_FILES } from './state-files.js'

describe.skipIf(TEST_POSTGRES === undefined)('the state database opened in a Postgres', { timeout: 60_000 }, () => {
  let base: TestDatabase
  let dir: string
  let stateDir: string
  let log: string[]
  const opened: StateDatabase[] = []

  beforeEach(async () => {
    base = await newTestDatabase()
    dir = mkdtempSync(join(tmpdir(), 'even-keel-pg-'))
    stateDir = join(dir, 'state')
    mkdirSync(stateDir)
    log = []
  })
  afterEach(async () => {
    await Promise.all(opened.splice(0).map((database) => database.close()))
    await base.drop()
    rmSync(dir, { recursive: true, force: true })
  })

  const note = (line: string) => void log.push(line)
  const open = async (options: Partial<ServerOpenOptions> = {}) => {
    const database = await openServerDatabase({ stateDir, settings: base.settings, oldFiles: [STATE_FILES.chain], log: note, fenced: () => {}, timing: { retryMs: 20 }, ...options })
    opened.push(database)
    return database
  }
  const refusal = (run: Promise<unknown>) => run.then(() => undefined, (error: unknown) => error)
  const codeOf = async (run: Promise<unknown>) => noticeOf(await refusal(run)).code
  const env = () => ({
    EVEN_KEEL_DB_HOST: base.settings.host, EVEN_KEEL_DB_PORT: String(base.settings.port), EVEN_KEEL_DB_NAME: base.settings.database,
    EVEN_KEEL_DB_USER: base.settings.user, EVEN_KEEL_DB_PASSWORD: base.settings.password,
  })
  /** A PGlite folder of the state folder with the sample of `version` in it, brought to the current schema. */
  const folderState = async (version = 85) => {
    const path = dataDirOf(databaseDirOf(stateDir))
    mkdirSync(databaseDirOf(stateDir), { recursive: true })
    const db = await openDatabase(path, STEPS.slice(0, 1))
    await db.exec('drop schema public cascade; create schema public')
    await db.exec(fixture(version))
    await db.exec('set search_path = public')
    await db.close()
    const database = await openStateDatabase(databaseDirOf(stateDir))
    try {
      return await rowsOf(database.db)
    } finally {
      await database.close()
    }
  }

  it('makes the same schema as in a folder, and finds it made the next time', async () => {
    const before = vi.fn(async () => {})
    const { db, close } = await open({ beforeSteps: before })
    expect(await databaseVersion(db)).toBe(DATABASE_VERSION)
    const local = await openDatabase(undefined)
    const [there, here] = [await schemaOf(db), await schemaOf(local)]
    await local.close()
    // The two may sort names differently (the database's collation), and an older server does not list not null constraints.
    const sorted = (rows: unknown[]) => rows.map((row) => JSON.stringify(row)).filter((row) => !row.includes('"def":"NOT NULL')).sort()
    for (const part of ['columns', 'indexes', 'constraints'] as const) expect(sorted(there[part])).toEqual(sorted(here[part]))
    await close()
    const again = await open({ beforeSteps: before })
    expect(await databaseVersion(again.db)).toBe(DATABASE_VERSION)
    expect(before).not.toHaveBeenCalled()
  })

  it('saves the rows of the server before new steps, for the copy made once the service is up', async () => {
    const old = await openDatabase(undefined, STEPS.slice(0, -1))
    const rows = await rowsOf(old)
    await old.close()
    await fillServer(rows, DATABASE_VERSION - 1, { settings: base.settings, log: note })
    const { db } = await open({ beforeSteps: saveRowsBeforeSteps(stateDir, note) })
    expect(await databaseVersion(db)).toBe(DATABASE_VERSION)
    const [saved] = savedRows(stateDir)
    expect(await copyOfSaved(saved!.file, join(dir, 'copy'), stateDir)).toMatchObject({ version: DATABASE_VERSION - 1 })
  })

  it('holds the state folder too: one service per installation', async () => {
    const { close } = await open()
    expect(existsSync(join(databaseDirOf(stateDir), 'owner.json'))).toBe(true)
    const other = await newTestDatabase()
    try {
      expect(await codeOf(open({ settings: other.settings }))).toBe('storage.held')
      // The refused start let the database's lock go.
      await (await PostgresDatabase.open(other.settings, { log: note, fenced: () => {} })).close()
    } finally {
      await other.drop()
    }
    await close()
    expect(existsSync(join(databaseDirOf(stateDir), 'owner.json'))).toBe(false)
  })

  it('waits with an empty database next to a state on disk, and starts once it is moved', async () => {
    await folderState()
    const refused = await refusal(open())
    expect(refused).toBeInstanceOf(ServerWaitError)
    expect(noticeOf(refused).code).toBe('storage.notTransferred')
    await transferToServer({ stateDir, settings: base.settings, log: note })
    const { db } = await open()
    expect((await loadChainState(db)).active.map(({ project }) => project)).toEqual([ABC])
    expect(log).toEqual([expect.stringMatching(/pgdata is kept and not read/)])
  })

  /** The page's mark in the folder, with a write made right before the stop. */
  const markFolder = async (server = serverName(base.settings)) => {
    const local = await openStateDatabase(databaseDirOf(stateDir))
    await setStateValue(local.db, 'storage.moveTo', server)
    await setStateValue(local.db, 'updates.dismissed', '9.9.9')
    await local.close()
  }

  it('moves the folder at the start the page asked for, with the last write, and marks the folder moved', async () => {
    await folderState()
    await markFolder()
    const { db } = await open()
    expect(await stateValue(db, 'updates.dismissed')).toBe('9.9.9')
    expect((await loadChainState(db)).active.map(({ project }) => project)).toEqual([ABC])
    expect(await stateValue(db, 'storage.moveTo')).toBeUndefined()
    expect(await stateValue(db, 'storage.movedTo')).toBeUndefined()
    expect(log).toContainEqual(expect.stringMatching(/moved the state into .* as the page asked/))
    await Promise.all(opened.splice(0).map((database) => database.close()))
    expect(await folderValue(databaseDirOf(stateDir), 'storage.moveTo')).toBeUndefined()
    expect(await folderValue(databaseDirOf(stateDir), 'storage.movedTo')).toBe(serverName(base.settings))
    // The next start opens the database as it is.
    expect(await stateValue((await open()).db, 'updates.dismissed')).toBe('9.9.9')
  })

  it('does not move into another database than the page asked for', async () => {
    await folderState()
    await markFolder('elsewhere:5432/other')
    expect(await codeOf(open())).toBe('storage.notTransferred')
  })

  it('sends the start back to the folder when the asked database is not empty or not there', async () => {
    await folderState()
    await markFolder()
    await onDatabase('create table cost (id integer)')
    const foreign = await refusal(open())
    expect(foreign).toBeInstanceOf(MoveFailedError)
    expect(noticeOf(foreign)).toMatchObject({ code: 'storage.moveFailed', cause: { code: 'storage.serverForeign' } })
    await onDatabase('drop table cost')
    mkdirSync(join(dir, 'other'))
    await (await openServerDatabase({ stateDir: join(dir, 'other'), settings: base.settings, oldFiles: [], log: note, fenced: () => {} })).close()
    expect(noticeOf(await refusal(open())).cause).toMatchObject({ code: 'storage.serverNotEmpty' })
    const gone = { ...base.settings, port: 1 }
    await markFolder(serverName(gone))
    expect(await codeOf(open({ settings: gone }))).toBe('storage.moveFailed')
    expect(await folderValue(databaseDirOf(stateDir), 'storage.movedTo')).toBeUndefined()
  })

  it('waits with an empty database next to a state file of v0.1', async () => {
    writeFileSync(join(stateDir, STATE_FILES.chain), '{}')
    expect(await codeOf(open())).toBe('storage.notTransferred')
  })

  it('refuses a database of something else and one of a newer Even Keel', async () => {
    await onDatabase('create table schema_version (version integer)', 'create table cost (id integer)')
    const foreign = await refusal(open())
    expect(noticeOf(foreign)).toMatchObject({ code: 'storage.serverForeign', params: { table: 'cost' } })
    expect(foreign).not.toBeInstanceOf(ServerWaitError)
    expect(await codeOf(readStateDatabase(stateDir, env()))).toBe('storage.serverForeign')
    await onDatabase('drop table cost', 'drop table schema_version')
    const { db, close } = await open()
    await db.query('update schema_version set version = 9999')
    await close()
    expect(await codeOf(open())).toBe('storage.newerDatabase')
    expect(await codeOf(readStateDatabase(stateDir, env()))).toBe('storage.newerDatabase')
  })

  it('refuses a database whose text is not UTF8', async () => {
    const latin = await newTestDatabase('template0', "encoding 'LATIN1' locale 'C'")
    try {
      expect(await codeOf(open({ settings: latin.settings }))).toBe('storage.serverEncoding')
    } finally {
      await latin.drop()
    }
  })

  it('reconnects to its own database, and gives up one another hub opened meanwhile', async () => {
    const relay = await relayTo(base.settings)
    const fenced = vi.fn()
    const { db, link } = await open({ settings: relay.settings, fenced })
    relay.cut()
    await setStateValue(db, 'updates.dismissed', '1.2.3').catch(() => {})
    await setStateValue(db, 'updates.dismissed', '1.2.4')
    expect(await stateValue(db, 'updates.dismissed')).toBe('1.2.4')
    expect(link!.view()).toEqual({ server: expect.stringContaining(base.settings.database), lostAt: null })

    relay.cut(true)
    const elsewhere = join(dir, 'elsewhere')
    await vi.waitFor(async () => (await open({ stateDir: elsewhere })).close(), { timeout: 10_000 })
    const waiting = refusal(setStateValue(db, 'updates.dismissed', '0.0.1'))
    relay.allow()
    expect(String(await waiting)).toMatch(/another Even Keel wrote/)
    expect(fenced).toHaveBeenCalledOnce()
    await relay.close()
  })

  it('tries again from the start when the connection breaks while the schema is being made', async () => {
    const relay = await relayTo(base.settings)
    const fenced = vi.fn()
    let cut = false
    const query = PostgresDatabase.prototype.transaction
    const spy = vi.spyOn(PostgresDatabase.prototype, 'transaction').mockImplementation(function (this: PostgresDatabase, body) {
      return query.call(this, async (tx) => {
        if (!cut) relay.cut()
        cut = true
        return body(tx)
      }) as never
    })
    const broken = await refusal(open({ settings: relay.settings, fenced }))
    spy.mockRestore()
    expect(broken).toBeInstanceOf(ServerWaitError)
    expect(noticeOf(broken).code).toBe('storage.serverUnreachable')
    expect(fenced).not.toHaveBeenCalled()
    expect(await databaseVersion((await open({ settings: relay.settings })).db)).toBe(DATABASE_VERSION)
    await Promise.all(opened.splice(0).map((database) => database.close()))
    await relay.close()
  })

  it('moves every row of the folder into an empty database, and leaves the folder as it is but for the mark', async () => {
    const before = await folderState()
    const moved = await transferToServer({ stateDir, settings: base.settings, log: note })
    expect(moved.version).toBe(DATABASE_VERSION)
    expect(Object.values(moved.tables).reduce((sum, count) => sum + count, 0)).toBeGreaterThan(20)
    const reader = (await readStateDatabase(stateDir, env()))!
    expect(await rowsOf(reader.db)).toEqual(before)
    await reader.close()
    const kept = await openStateDatabase(databaseDirOf(stateDir))
    const { service_state: state, ...rest } = await rowsOf(kept.db)
    expect(state!.filter((row) => row.name !== 'storage.movedTo')).toEqual(before.service_state)
    const { service_state: _, ...others } = before
    expect(rest).toEqual(others)
    expect(await stateValue(kept.db, 'storage.movedTo')).toBe(moved.server)
    await kept.close()
    // The counters of the id columns go on from the moved rows.
    const { db } = await open()
    const { rows } = await db.query<{ next: number; last: number }>("select nextval(pg_get_serial_sequence('launches', 'id')) as next, max(id) as last from launches")
    expect(rows[0]!.last).toBeGreaterThan(0)
    expect(rows[0]!.next).toBe(rows[0]!.last + 1)
  })

  it('moves nothing into a database that has something in it, its own or not', async () => {
    await folderState()
    await onDatabase('create table cost (id integer)')
    expect(await codeOf(transferToServer({ stateDir, settings: base.settings, log: note }))).toBe('storage.serverForeign')
    await onDatabase('drop table cost')
    await transferToServer({ stateDir, settings: base.settings, log: note })
    expect(await codeOf(transferToServer({ stateDir, settings: base.settings, log: note }))).toBe('storage.serverNotEmpty')
  })

  it('moves nothing without a folder, from a folder in use, or into a database in use', async () => {
    const move = () => transferToServer({ stateDir, settings: base.settings, log: note, lockWaitMs: 300 })
    expect(await codeOf(move())).toBe('storage.nothingToTransfer')
    await folderState()
    const local = await openStateDatabase(databaseDirOf(stateDir))
    expect(await codeOf(move())).toBe('storage.held')
    await local.close()
    const held = await PostgresDatabase.open(base.settings, { log: note, fenced: () => {} })
    expect(await codeOf(move())).toBe('storage.serverHeld')
    await held.close()
    expect((await move()).version).toBe(DATABASE_VERSION)
  })

  it('is read from outside by the same variables, also while the service holds it', async () => {
    expect(await readStateDatabase(stateDir, env())).toBeUndefined()
    const { db } = await prepareDatabase({ stateDir, log: note, server: { settings: base.settings, fenced: () => {} } }).then((database) => (opened.push(database), database))
    await setStateValue(db, 'updates.dismissed', '1.2.3')
    const reader = (await readStateDatabase(stateDir, env()))!
    expect(await stateValue(reader.db, 'updates.dismissed')).toBe('1.2.3')
    await reader.close()
  })

  async function onDatabase(...statements: string[]): Promise<void> {
    const db: Database = await PostgresDatabase.open(base.settings, { log: note, fenced: () => {} })
    for (const sql of statements) await db.exec(sql)
    await db.close()
  }
})

describe.skipIf(TEST_POSTGRES === undefined)('the test server', () => {
  it('is one the steps can run on', async () => {
    const [row] = await onServer<{ number: number }>("select current_setting('server_version_num')::int as number")
    expect(row!.number).toBeGreaterThanOrEqual(150_000)
  })
})
