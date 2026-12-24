import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { TurnRegistry } from '../codex/turns.js'
import { NoticeError } from '../notice/notice.js'
import { OpenCodeCli } from './cli.js'
import { SampleDatabase } from './db-v2.fixture.js'
import { copyBeforeMove, copyBeforeMoveNow, copyFile } from './move.js'

const samples: SampleDatabase[] = []
afterEach(() => {
  for (const { dir } of samples.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
})

const T0 = Date.parse('2026-12-23T06:00:00.000Z')

function sample(...schemas: ConstructorParameters<typeof SampleDatabase>): SampleDatabase {
  const db = new SampleDatabase(...schemas)
  samples.push(db)
  return db
}

function sessionsIn(file: string): string[] {
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    return (db.prepare('select id from session order by id').all() as { id: string }[]).map(({ id }) => id)
  } finally {
    db.close()
  }
}

const old = (file: string) => utimesSync(file, T0 / 1000, T0 / 1000)

describe.each([
  ['copyBeforeMove', async (dir: string) => copyBeforeMove(dir)],
  ['copyBeforeMoveNow', async (dir: string) => copyBeforeMoveNow(dir)],
])('%s', (_name, copy) => {
  it("keeps 1.x's database, with what is still in its WAL, and leaves no other file", async () => {
    const db = sample('v1', 'credentials')
    const writer = new DatabaseSync(db.file)
    try {
      writer.exec('pragma journal_mode = wal')
      db.session1('ses_1', T0)
      await copy(db.dir)
    } finally {
      writer.close()
    }
    // Listed first: reading a copy in WAL mode leaves files of its own beside it.
    expect(readdirSync(dirname(db.file)).filter((name) => name.includes('.1x'))).toEqual(['opencode.db.1x'])
    expect(sessionsIn(copyFile(db.dir))).toEqual(['ses_1'])
  })

  it.each([['OpenCode 2 has moved', ['v1', 'v2']], ['OpenCode 2 made', ['v2']]] as const)('copies nothing of a database %s', async (_what, schemas) => {
    const db = sample(...schemas)
    await copy(db.dir)
    expect(existsSync(copyFile(db.dir))).toBe(false)
  })

  it('makes no database in a folder without one', async () => {
    const db = sample('v1')
    rmSync(db.file)
    await copy(db.dir)
    expect(readdirSync(dirname(db.file))).toEqual([])
  })

  it('takes a later state over an old copy, but not over one a move may be running on', async () => {
    const db = sample('v1')
    db.session1('ses_1', T0)
    await copy(db.dir)
    db.session1('ses_2', T0)
    await copy(db.dir)
    expect(sessionsIn(copyFile(db.dir))).toEqual(['ses_1'])
    old(copyFile(db.dir))
    await copy(db.dir)
    expect(sessionsIn(copyFile(db.dir))).toEqual(['ses_1', 'ses_2'])
  })

  it('fails on a database it cannot read rather than letting it move', async () => {
    const db = sample('v1')
    writeFileSync(db.file, 'not a database, only a text long enough to have a header of its own'.repeat(20))
    await expect(copy(db.dir)).rejects.toThrow(/not a database/)
    expect(existsSync(copyFile(db.dir))).toBe(false)
  })
})

it('copies once for turns that start together', async () => {
  const db = sample('v1')
  await Promise.all([copyBeforeMove(db.dir), copyBeforeMove(db.dir), copyBeforeMove(db.dir)])
  expect(readdirSync(dirname(db.file)).filter((name) => name.includes('.1x'))).toEqual(['opencode.db.1x'])
})

/** Node plays OpenCode: each command notes whether the copy was there when it ran. */
function setup(major: number) {
  const db = sample('v1')
  const note = `require('node:fs').appendFileSync(${JSON.stringify(join(db.dir, 'calls'))}, require('node:path').basename(process.argv[1]) + ' ' + require('node:fs').existsSync(${JSON.stringify(copyFile(db.dir))}) + '\\n')`
  for (const command of ['models', 'auth', 'providers', 'session']) writeFileSync(join(db.dir, command), note)
  writeFileSync(join(db.dir, 'run'), `${note}\nconsole.log(JSON.stringify({ type: 'text', sessionID: 'ses_1', part: { text: 'done' } }))`)
  const cli = new OpenCodeCli(() => process.execPath, 20_000, () => process.env, new TurnRegistry(db.dir), undefined, { of: async () => major, now: () => major })
  const home = { key: 'example', dir: db.dir, agent: 'opencode' as const, global: false }
  const calls = () => (existsSync(join(db.dir, 'calls')) ? readFileSync(join(db.dir, 'calls'), 'utf8').trim().split('\n') : [])
  return { db, cli, home, calls }
}

describe('the first run of OpenCode 2 in a folder of 1.x', { timeout: 40_000 }, () => {
  it.each([[2, 'true'], [1, 'false']] as const)('by a turn of %s.x: the copy is there before the command — %s', async (major, there) => {
    const { db, cli, home, calls } = setup(major)
    await cli.write(home, { cwd: db.dir, prompt: 'go', model: null, timeoutMs: 20_000 })
    expect(calls()).toEqual([`run ${there}`, `session ${there}`])
  })

  it('by the list of models: too', async () => {
    const { cli, home, calls } = setup(2)
    await cli.models(home)
    expect(calls()).toEqual(['models true'])
  })

  it('by a sign-in: too', async () => {
    const { cli, home, calls } = setup(2)
    await new Promise((resolve) => cli.login(home, 'chatgpt').on('close', resolve))
    expect(calls()).toEqual(['auth true'])
  })

  it('does not happen when the copy fails', async () => {
    const { db, cli, home, calls } = setup(2)
    mkdirSync(join(copyFile(db.dir), 'in-the-way'), { recursive: true })
    old(copyFile(db.dir))
    const error = await cli.models(home).catch((caught: unknown) => caught)
    expect((error as NoticeError).notice).toMatchObject({ code: 'opencode.copyFailed', params: { account: 'example' }, detail: expect.any(String) })
    expect(() => cli.login(home, 'chatgpt')).toThrow(NoticeError)
    const start = { name: 'ABC-1', cwd: db.dir, model: 'example/model', prompt: 'go' }
    expect(((await cli.launch(home, start).catch((caught: unknown) => caught)) as NoticeError).notice.code).toBe('opencode.copyFailed')
    expect(calls()).toEqual([])
  })
})
