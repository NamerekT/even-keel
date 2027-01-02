import { existsSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { TurnRegistry } from '../codex/turns.js'
import { NoticeError } from '../notice/notice.js'
import { OpenCodeCli } from './cli.js'
import { SampleDatabase } from './db-v2.fixture.js'
import { authFile, keyOf } from './home.js'

const samples: SampleDatabase[] = []
afterEach(() => {
  for (const { dir } of samples.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
})

const T0 = Date.parse('2026-12-23T06:00:00.000Z')
const OLD = 'sk-ant-fake.example.com.0000'
const NEXT = 'sk-ant-fake.example.com.1111'
const key = (value: string) => ({ type: 'key', key: value })
const chatGpt = (access: string) => ({ type: 'oauth', methodID: 'chatgpt-headless', refresh: 'r', access, expires: 1 })

/**
 * A folder and the `auth` of OpenCode 2 that Node runs in it: it notes its arguments and changes the table as 2.6.7's
 * sources do. `before` runs first and may end the process; `afterRun` is how a `run` ends once it has printed.
 */
function setup(major = 2, before = '', afterRun = '') {
  const db = new SampleDatabase('v1', 'v2', 'credentials')
  samples.push(db)
  const note = `
    const fs = require('node:fs')
    const args = process.argv.slice(2)
    fs.appendFileSync('calls', JSON.stringify([require('node:path').basename(process.argv[1]), ...args]) + '\\n')`
  writeFileSync(join(db.dir, 'auth'), `${note}
    ${before}
    const { DatabaseSync } = require('node:sqlite')
    const db = new DatabaseSync(${JSON.stringify(db.file)})
    if (args[0] === 'import') for (const { id, integrationID, label, value } of JSON.parse(fs.readFileSync(0, 'utf8'))) {
      const first = db.prepare('select 1 from credential where integration_id = ?').get(integrationID) === undefined
      db.prepare('insert into credential (id, integration_id, label, value, active, time_created, time_updated) values (?, ?, ?, ?, ?, ?, ?)')
        .run(id, integrationID, label, JSON.stringify(value), Number(first), Date.now(), Date.now())
    }
    if (args[0] === 'logout') {
      db.prepare('delete from credential where integration_id = ? and id = ?').run(args[1], args[2])
      if (db.prepare('select 1 from credential where integration_id = ? and active = 1').get(args[1]) === undefined)
        db.prepare('update credential set active = 1 where id = (select id from credential where integration_id = ? order by time_created desc, id desc limit 1)').run(args[1])
    }
  `)
  for (const command of ['models', 'session']) writeFileSync(join(db.dir, command), `${note}\nconsole.log('anthropic/claude-example')`)
  writeFileSync(join(db.dir, 'run'), `${note}
    fs.writeFileSync('config.json', process.env.OPENCODE_CONFIG_CONTENT)
    console.log(JSON.stringify({ type: 'text', sessionID: 'ses_1', part: { text: 'done' } }))
    ${afterRun}`)
  const cli = new OpenCodeCli(() => process.execPath, 20_000, () => process.env, new TurnRegistry(db.dir), undefined, { of: async () => major, now: () => major })
  const home = { key: 'example', dir: db.dir, agent: 'opencode' as const, global: false }
  const calls = () => (existsSync(join(db.dir, 'calls')) ? readFileSync(join(db.dir, 'calls'), 'utf8').trim().split('\n').map((line) => JSON.parse(line) as string[]) : [])
  const ids = () => {
    let rows: string[] = []
    db.write((base) => (rows = (base.prepare('select id from credential order by time_created').all() as { id: string }[]).map(({ id }) => id)))
    return rows
  }
  return { db, cli, home, calls, ids }
}

const noticeOf = async (done: Promise<unknown>) => {
  const error = await done.catch((caught: unknown) => caught)
  expect(error).toBeInstanceOf(NoticeError)
  return (error as NoticeError).notice
}

describe('a new key in a folder of OpenCode 2 (BTN-2327)', { timeout: 40_000 }, () => {
  it("is imported before the provider's old ones are signed out, another provider's stay, and auth.json follows with its time", async () => {
    const { db, cli, home, calls, ids } = setup()
    writeFileSync(authFile(db.dir), JSON.stringify({ anthropic: { type: 'api', key: OLD }, openrouter: { type: 'api', key: 'sk-or-fake' } }))
    utimesSync(authFile(db.dir), T0 / 1000, T0 / 1000)
    db.move(T0 + 1)
    db.credential('cred_1', 'anthropic', key(OLD), T0 + 1)
    db.credential('cred_2', 'openrouter', key('sk-or-fake'), T0 + 1)
    expect(await cli.replaceKey(home, NEXT)).toBe(true)
    expect(calls()).toEqual([['auth', 'import', '--standalone'], ['auth', 'logout', 'anthropic', 'cred_1', '--standalone']])
    expect(ids()).toEqual(['cred_2', expect.stringMatching(/^cred_[0-9a-f]{32}$/)])
    expect(keyOf(db.dir)).toBe(NEXT)
    expect(JSON.parse(readFileSync(authFile(db.dir), 'utf8'))).toEqual({ anthropic: { type: 'api', key: NEXT }, openrouter: { type: 'api', key: 'sk-or-fake' } })
    expect(statSync(authFile(db.dir)).mtimeMs).toBe(T0)
  })

  it('leaves the account its old key when the import fails, and never shows the new one', async () => {
    const { db, cli, home, calls } = setup(2, `console.error('Expected string, got ' + fs.readFileSync(0, 'utf8')); process.exit(1)`)
    db.move(T0)
    db.credential('cred_1', 'anthropic', key(OLD), T0)
    const refused = await noticeOf(cli.replaceKey(home, NEXT))
    expect(refused).toMatchObject({ code: 'opencode.keyFailed', params: { account: 'example' } })
    expect(refused.detail).toContain('Expected string')
    expect(refused.detail).not.toContain(NEXT)
    expect(calls()).toHaveLength(1)
    expect(keyOf(db.dir)).toBe(OLD)
  })

  it('signs nothing out when the import said nothing and brought nothing', async () => {
    const { db, cli, home, calls } = setup(2, 'process.exit(0)')
    db.move(T0)
    db.credential('cred_1', 'anthropic', key(OLD), T0)
    expect(await noticeOf(cli.replaceKey(home, NEXT))).toMatchObject({ code: 'opencode.keyFailed' })
    expect(calls()).toHaveLength(1)
  })

  it.each([['whose database only 1.x has used', 2, false], ['back on 1.x', 1, true]] as const)('is left to auth.json in a folder %s', async (_name, major, moved) => {
    const { db, cli, home, calls } = setup(major)
    if (moved) db.move(T0)
    expect(await cli.replaceKey(home, NEXT)).toBe(false)
    expect(calls()).toEqual([])
  })
})

describe('signing out of a folder of OpenCode 2', { timeout: 40_000 }, () => {
  it("signs every provider's credential out, the inactive ones too, and drops auth.json", async () => {
    const { db, cli, home, ids } = setup()
    writeFileSync(authFile(db.dir), '{}')
    db.move(T0)
    db.credential('cred_1', 'openai', chatGpt('a'), T0, false)
    db.credential('cred_2', 'openai', chatGpt('b'), T0 + 1)
    db.credential('mcp', 'mcp_docs', chatGpt('c'), T0)
    await cli.logout(home)
    expect(ids()).toEqual(['mcp'])
    expect(existsSync(authFile(db.dir))).toBe(false)
  })

  it('says so when OpenCode refuses, and keeps auth.json', async () => {
    const { db, cli, home } = setup(2, `console.error('locked'); process.exit(1)`)
    writeFileSync(authFile(db.dir), '{}')
    db.move(T0)
    db.credential('cred_1', 'openai', chatGpt('a'), T0)
    expect(await noticeOf(cli.logout(home))).toMatchObject({ code: 'opencode.signOutFailed', params: { account: 'example' }, detail: 'exited with 1: locked' })
    expect(existsSync(authFile(db.dir))).toBe(true)
  })

  it('is dropping auth.json on 1.x', async () => {
    const { db, cli, home, calls } = setup(1)
    writeFileSync(authFile(db.dir), '{}')
    await cli.logout(home)
    expect(existsSync(authFile(db.dir))).toBe(false)
    expect(calls()).toEqual([])
  })
})

describe('a sign-in through OpenCode 2', { timeout: 40_000 }, () => {
  const ended = (child: ReturnType<OpenCodeCli['login']>) => new Promise((resolve) => child.on('close', resolve))

  it.each([
    ['chatgpt', ['openai', '--method', 'chatgpt-headless']],
    ['copilot', ['github-copilot', '--method', 'device', '--answer', 'deploymentType=github.com']],
  ])('of %s asks nothing in the terminal', async (method, args) => {
    const { cli, home, calls } = setup()
    expect(await ended(cli.login(home, method))).toBe(0)
    expect(calls()).toEqual([['auth', 'login', ...args, '--standalone']])
  })

  it('is taken back alone: not the one before it, nor what the move took from auth.json meanwhile', async () => {
    const { db, cli, home, ids } = setup()
    db.credential('cred_old', 'openai', chatGpt('john'), T0)
    await ended(cli.login(home, 'chatgpt'))
    const now = Date.now()
    db.credential('cred_moved', 'anthropic', key(OLD), now)
    db.move(now)
    db.credential('cred_new', 'openai', chatGpt('jane'), now + 1)
    expect(await cli.undoLogin(home)).toBe(true)
    expect(ids()).toEqual(['cred_old', 'cred_moved'])
  })

  it('is not taken back where 1.x signed in', async () => {
    const { db, cli, home } = setup(1)
    db.move(T0)
    expect(await cli.undoLogin(home)).toBe(false)
  })
})

describe('the other calls of the CLI', { timeout: 40_000 }, () => {
  it('ask OpenCode 2 for the models without the shared service, in the account folder', async () => {
    const { cli, home, calls } = setup()
    expect(await cli.models(home)).toEqual(['anthropic/claude-example'])
    expect(calls()).toEqual([['models', '--standalone']])
  })

  it.each([[2, '--standalone', ['--standalone']], [1, '--pure', []]] as const)('run a turn of its own in the form of %s.x and delete its session', async (major, flag, flags) => {
    const { db, cli, home, calls } = setup(major)
    await cli.write(home, { cwd: db.dir, prompt: 'go', model: null, timeoutMs: 20_000 })
    expect(calls()).toEqual([['run', flag, '--format', 'json', '--title', 'Even Keel'], ['session', 'delete', 'ses_1', ...flags]])
    expect('policies' in JSON.parse(readFileSync(join(db.dir, 'config.json'), 'utf8'))).toBe(major === 2)
  })

  it.each([
    ['exits with an error', 'process.exitCode = 1', 20_000, /^exited with 1: /],
    ['runs out of time', 'setInterval(() => {}, 1_000)', 5_000, /^timed out after 5000 ms$/],
  ])('delete the session of a turn that %s, and give its error (BTN-2871)', async (_, afterRun, timeoutMs, message) => {
    const { db, cli, home, calls } = setup(2, '', afterRun)
    await expect(cli.write(home, { cwd: db.dir, prompt: 'go', model: null, timeoutMs })).rejects.toThrow(message)
    expect(calls()).toContainEqual(['session', 'delete', 'ses_1', '--standalone'])
  })
})
