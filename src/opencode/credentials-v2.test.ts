import { rmSync, utimesSync, writeFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { SampleDatabase } from './db-v2.fixture.js'
import { authFile, copilotTokenOf, folderVendor, keyOf, parseAuth, readAuth } from './home.js'

const samples: SampleDatabase[] = []
afterEach(() => {
  for (const { dir } of samples.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const T0 = Date.parse('2026-12-23T06:00:00.000Z')
const OLD = 'sk-ant-fake.example.com.0000'
const NEXT = 'sk-ant-fake.example.com.1111'
const key = (value: string) => ({ type: 'key', key: value })

function sample(): SampleDatabase {
  const made = new SampleDatabase('v1', 'credentials')
  samples.push(made)
  return made
}

function authJson(db: SampleDatabase, at: number, value: string): void {
  writeFileSync(authFile(db.dir), JSON.stringify({ anthropic: { type: 'api', key: value } }))
  utimesSync(authFile(db.dir), at / 1000, at / 1000)
}

describe('the sign-ins of an OpenCode folder (BTN-2327)', () => {
  it("are auth.json's on 1.x, whose database has the credential table too, empty", () => {
    const db = sample()
    authJson(db, T0, OLD)
    expect(keyOf(db.dir)).toBe(OLD)
  })

  it("are the table's once OpenCode 2 has taken auth.json in, and a signed-out one has none", () => {
    const db = sample()
    authJson(db, T0, OLD)
    db.move(T0 + 1000)
    expect(parseAuth(readAuth(db.dir))).toMatchObject({ authMethod: 'none', subscriptionType: null })
    db.credential('cred_1', 'anthropic', key(NEXT), T0 + 1000, null)
    expect(keyOf(db.dir)).toBe(NEXT)
    expect(folderVendor(db.dir)).toBe('anthropic')
  })

  it("are auth.json's again when 1.x wrote it after the move, and the table's after its next change", () => {
    const db = sample()
    db.move(T0)
    db.credential('cred_1', 'anthropic', key(OLD), T0)
    authJson(db, T0 + 5000, NEXT)
    expect(keyOf(db.dir)).toBe(NEXT)
    db.write((base) => base.prepare('update credential set time_updated = ?').run(T0 + 9000))
    expect(keyOf(db.dir)).toBe(OLD)
  })

  it('take the active credential of a provider, else its newest one', () => {
    const db = sample()
    db.move(T0)
    db.credential('cred_1', 'anthropic', key(OLD), T0 + 1, true)
    db.credential('cred_2', 'anthropic', key(NEXT), T0 + 2, false)
    expect(keyOf(db.dir)).toBe(OLD)
    db.write((base) => base.exec('update credential set active = null'))
    expect(keyOf(db.dir)).toBe(NEXT)
  })

  it("leave out an MCP server's sign-in", () => {
    const db = sample()
    db.move(T0)
    db.credential('cred_1', 'mcp_docs', { type: 'oauth', methodID: 'oauth', refresh: 'r', access: 'a', expires: 1 }, T0)
    expect(JSON.parse(readAuth(db.dir)!)).toEqual({})
  })

  it('have the fields of auth.json: the ChatGPT account, the GitHub token, a refused renewal', () => {
    const db = sample()
    db.move(T0)
    db.credential('cred_1', 'openai', { type: 'oauth', methodID: 'chatgpt-headless', refresh: '', access: '', expires: 0, metadata: { accountID: 'acc-1', rejected: true } }, T0)
    db.credential('cred_2', 'github-copilot', { type: 'oauth', methodID: 'device', refresh: 'gho_fake', access: 'gho_fake', expires: 0 }, T0)
    expect(JSON.parse(readAuth(db.dir)!).openai).toEqual({ type: 'oauth', refresh: '', access: '', expires: 0, accountId: 'acc-1', rejected: true })
    expect(copilotTokenOf(readAuth(db.dir))).toBe('gho_fake')
  })

  it('stay as last read while the database cannot be read', () => {
    const db = sample()
    db.move(T0)
    db.credential('cred_1', 'anthropic', key(OLD), T0)
    expect(keyOf(db.dir)).toBe(OLD)
    writeFileSync(db.file, 'not a database at all')
    expect(keyOf(db.dir)).toBe(OLD)
  })
})
