import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { newTestDatabase, TEST_POSTGRES, type TestDatabase } from '../../test/postgres-server.js'
import { noticeOf } from '../notice/notice.js'
import { openDatabase } from '../storage/database.js'
import type { StateDbForm } from '../storage/move-model.js'
import { serverName } from '../storage/postgres-client.js'
import { openServerDatabase } from '../storage/postgres-open.js'
import { stateValue } from '../storage/service-state.js'
import type { StateDatabase } from '../storage/owner.js'
import { stateDbControl, type StateDbDeps } from './state-db.js'

describe('the state database form of a running hub', () => {
  it('never goes back to the built-in database by itself', async () => {
    const control = stateDbControl({} as StateDbDeps)
    expect(noticeOf(await control.local().catch((error: unknown) => error)).code).toBe('storage.backByHand')
  })
})

describe.skipIf(TEST_POSTGRES === undefined)('the state database form of a running hub on a Postgres', { timeout: 60_000 }, () => {
  let target: TestDatabase
  let dir: string
  let local: PGlite
  const closing: Array<() => Promise<unknown>> = []
  let update: ReturnType<typeof vi.fn>
  let restart: ReturnType<typeof vi.fn>

  beforeEach(async () => {
    target = await newTestDatabase()
    dir = mkdtempSync(join(tmpdir(), 'even-keel-state-db-'))
    local = await openDatabase(undefined)
    closing.push(() => local.close())
    update = vi.fn()
    restart = vi.fn(async () => {})
  })
  afterEach(async () => {
    for (const close of closing.splice(0).reverse()) await close()
    await target.drop()
    rmSync(dir, { recursive: true, force: true })
  })

  const formOf = (database: TestDatabase, change: Partial<StateDbForm> = {}): StateDbForm => ({
    host: database.settings.host, port: database.settings.port, name: database.settings.database, user: database.settings.user, password: database.settings.password, ...change,
  })
  const control = (deps: Partial<StateDbDeps> = {}) =>
    stateDbControl({ db: local, onServer: false, env: {}, secrets: { update }, updater: { canRestart: () => true, running: () => false, restart }, log: () => {}, ...deps })
  const codeOf = async (run: Promise<unknown>) => noticeOf(await run.then(() => undefined, (error: unknown) => error)).code
  const untouched = async () => {
    expect(update).not.toHaveBeenCalled()
    expect(restart).not.toHaveBeenCalled()
    expect(await stateValue(local, 'storage.moveTo')).toBeUndefined()
  }
  /** A database Even Keel already runs on: its schema and its owner. */
  const running = async (database: TestDatabase): Promise<StateDatabase> => {
    const stateDir = join(dir, database.settings.database)
    mkdirSync(stateDir)
    const opened = await openServerDatabase({ stateDir, settings: database.settings, oldFiles: [], log: () => {}, fenced: () => {} })
    closing.push(() => opened.close())
    return opened
  }

  it('marks the move, writes the variables and restarts for an empty database', async () => {
    await control().server(formOf(target))
    expect(await stateValue(local, 'storage.moveTo')).toBe(serverName(target.settings))
    expect(update).toHaveBeenCalledWith({
      EVEN_KEEL_DB_HOST: target.settings.host, EVEN_KEEL_DB_PORT: String(target.settings.port), EVEN_KEEL_DB_NAME: target.settings.database,
      EVEN_KEEL_DB_USER: target.settings.user, EVEN_KEEL_DB_PASSWORD: target.settings.password,
    })
    expect(restart).toHaveBeenCalledOnce()
  })

  it('refuses a database that already has the state, and leaves .env alone', async () => {
    await running(target)
    expect(await codeOf(control().server(formOf(target)))).toBe('storage.serverNotEmpty')
    await untouched()
  })

  it('refuses a wrong password, and leaves .env alone', async () => {
    expect(await codeOf(control().server(formOf(target, { password: 'wrong' })))).toBe('storage.serverRefused')
    await untouched()
  })

  it('refuses where nothing can restart it, before anything is written', async () => {
    expect(await codeOf(control({ updater: { canRestart: () => false, running: () => false, restart } }).server(formOf(target)))).toBe('storage.moveNoRestart')
    await untouched()
  })

  it('takes away the mark when .env cannot be written', async () => {
    update.mockImplementation(() => {
      throw new Error('outer')
    })
    await expect(control().server(formOf(target))).rejects.toThrow('outer')
    expect(await stateValue(local, 'storage.moveTo')).toBeUndefined()
    expect(restart).not.toHaveBeenCalled()
  })

  describe('already on a Postgres', () => {
    it('changes the password of the same database and restarts', async () => {
      const current = await running(target)
      const env = { EVEN_KEEL_DB_HOST: target.settings.host, EVEN_KEEL_DB_PORT: String(target.settings.port), EVEN_KEEL_DB_NAME: target.settings.database, EVEN_KEEL_DB_USER: target.settings.user, EVEN_KEEL_DB_PASSWORD: 'old' }
      await control({ db: current.db, onServer: true, env }).server(formOf(target))
      expect(update).toHaveBeenCalledWith({ EVEN_KEEL_DB_PASSWORD: target.settings.password })
      expect(restart).toHaveBeenCalledOnce()
      expect(await stateValue(current.db, 'storage.moveTo')).toBeUndefined()
    })

    it('refuses another database, and leaves .env alone', async () => {
      const current = await running(target)
      const other = await newTestDatabase()
      closing.push(() => other.drop())
      await running(other)
      expect(await codeOf(control({ db: current.db, onServer: true }).server(formOf(other)))).toBe('storage.otherServer')
      expect(update).not.toHaveBeenCalled()
      expect(restart).not.toHaveBeenCalled()
    })

    it('refuses an empty database too: the state would stay behind', async () => {
      const current = await running(target)
      const other = await newTestDatabase()
      closing.push(() => other.drop())
      expect(await codeOf(control({ db: current.db, onServer: true }).server(formOf(other)))).toBe('storage.otherServer')
      expect(update).not.toHaveBeenCalled()
    })
  })
})
