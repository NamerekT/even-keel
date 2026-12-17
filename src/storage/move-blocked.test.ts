import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { notice, noticeOf, type Notice } from '../notice/notice.js'
import { blockedStorage } from './move-blocked.js'
import { databaseDirOf, openStateDatabase } from './owner.js'
import { setStateValue } from './service-state.js'

describe('the form of the page blocked on its Postgres (BTN-2163)', { timeout: 30_000 }, () => {
  let dir: string
  let stateDir: string
  let envFile: string
  let env: NodeJS.ProcessEnv
  let reason: Notice
  const server = 'db.example.com:5432/even_keel'

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'even-keel-form-'))
    stateDir = join(dir, 'state')
    mkdirSync(stateDir)
    envFile = join(dir, '.env')
    writeFileSync(envFile, 'OTHER=1\nEVEN_KEEL_DB_HOST=db.example.com\nEVEN_KEEL_DB_NAME=even_keel\nEVEN_KEEL_DB_PASSWORD=old\n')
    env = { EVEN_KEEL_DB_HOST: 'db.example.com', EVEN_KEEL_DB_NAME: 'even_keel', EVEN_KEEL_DB_PASSWORD: 'old' }
    reason = notice('storage.serverRefused', { server })
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const form = (outer: string[] = []) => {
    const retry = vi.fn()
    return { retry, storage: blockedStorage({ stateDir, envFile, env, outer: (name) => outer.includes(name), reason: () => reason, retry }) }
  }
  const folder = async (movedTo?: string) => {
    const database = await openStateDatabase(databaseDirOf(stateDir))
    if (movedTo !== undefined) await setStateValue(database.db, 'storage.movedTo', movedTo)
    await database.close()
  }
  const codeOf = (run: Promise<unknown>) => run.then(() => undefined, (error: unknown) => noticeOf(error).code)

  it('fixes the password and wakes the start at once, the other lines of .env kept', async () => {
    const { retry, storage } = form()
    expect(await storage.view()).toEqual({ fields: { host: 'db.example.com', port: 5432, name: 'even_keel', user: 'even_keel', passwordSet: true }, back: false })
    await storage.change({ mode: 'server', server: { host: 'db.example.com', port: 5433, name: 'even_keel', user: 'hub', password: 'new' } })
    expect(readFileSync(envFile, 'utf8')).toBe('OTHER=1\nEVEN_KEEL_DB_HOST=db.example.com\nEVEN_KEEL_DB_NAME=even_keel\nEVEN_KEEL_DB_PASSWORD=new\nEVEN_KEEL_DB_PORT=5433\nEVEN_KEEL_DB_USER=hub\n')
    expect(env).toMatchObject({ EVEN_KEEL_DB_PORT: '5433', EVEN_KEEL_DB_PASSWORD: 'new' })
    expect(retry).toHaveBeenCalledOnce()
    // An empty password keeps the one set.
    await storage.change({ mode: 'server', server: { host: 'db.example.com', port: 5432, name: 'even_keel', user: 'hub', password: '' } })
    expect(env.EVEN_KEEL_DB_PASSWORD).toBe('new')
  })

  it('goes back to the folder only while its state was never moved out', async () => {
    const { retry, storage } = form()
    expect(await codeOf(storage.change({ mode: 'local' }))).toBe('storage.backByHand')
    await folder(server)
    expect(await storage.view()).toMatchObject({ back: false })
    expect(await codeOf(storage.change({ mode: 'local' }))).toBe('storage.backAfterMove')
    expect(retry).not.toHaveBeenCalled()
    rmSync(databaseDirOf(stateDir), { recursive: true })
    await folder()
    expect(await storage.view()).toMatchObject({ back: true })
    await storage.change({ mode: 'local' })
    expect(readFileSync(envFile, 'utf8')).toBe('OTHER=1\nEVEN_KEEL_DB_NAME=even_keel\nEVEN_KEEL_DB_PASSWORD=old\n')
    expect(env.EVEN_KEEL_DB_HOST).toBeUndefined()
    expect(retry).toHaveBeenCalledOnce()
  })

  it('is not there for another reason, and does not touch a variable set from outside', async () => {
    const { storage } = form(['EVEN_KEEL_DB_PASSWORD'])
    expect(await codeOf(storage.change({ mode: 'server', server: { host: 'h', port: 5432, name: 'n', user: 'u', password: 'p' } }))).toBe('secrets.outer')
    expect(readFileSync(envFile, 'utf8')).toContain('EVEN_KEEL_DB_PASSWORD=old')
    reason = notice('storage.held', { path: 'x', pid: 1 } as never)
    expect(await storage.view()).toBeNull()
  })
})
