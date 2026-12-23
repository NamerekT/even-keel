import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { NoticeError, type Notice } from '../notice/notice.js'
import { BackupError, CHECK_FILE, ownCopies, ownName, savedText, type CopyCheck, type CopyJob } from './backup.js'
import { Backups, copyOnThread } from './backup-schedule.js'
import { rowsTextOf } from './copy.js'
import { DATABASE_VERSION } from './database.js'
import { memoryDatabase } from './memory.js'
import { savedRows, savedRowsDirOf } from './saved-rows.js'

const HOUR = 60 * 60_000

/** A copy the fake thread "made": its folder with a check, as the real one leaves it. */
function written(job: CopyJob, at: Date): CopyCheck {
  mkdirSync(job.dir, { recursive: true })
  const check: CopyCheck = { at: at.toISOString(), version: job.version, tables: {}, files: 0 }
  writeFileSync(join(job.dir, CHECK_FILE), JSON.stringify(check))
  return check
}

async function setup(options: { keep?: number; fail?: BackupError } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'ek-backups-'))
  let dir = join(root, 'backups')
  let clock = new Date('2026-11-13T10:00:00Z')
  const jobs: CopyJob[] = []
  let fail = options.fail
  let hold: Promise<void> | null = null
  const lines: string[] = []
  let changes = 0
  const db = await memoryDatabase()
  const make = () => new Backups({
    db,
    saved: () => savedRows(root),
    files: join(root, 'files'),
    settings: () => ({ dir, keep: options.keep ?? 14 }),
    run: async (job) => {
      jobs.push(job)
      if (hold !== null) await hold
      if (fail !== undefined) {
        mkdirSync(job.dir, { recursive: true })
        throw fail
      }
      return written(job, clock)
    },
    log: (line) => lines.push(line),
    changed: () => changes++,
    now: () => clock,
  })
  return {
    backups: make(),
    /** The service started again on the same folders. */
    again: make,
    save: (name: string, version: number) => {
      const file = join(savedRowsDirOf(root), `${name}.json`)
      mkdirSync(savedRowsDirOf(root), { recursive: true })
      writeFileSync(file, savedText(version, '{}'))
      return file
    },
    jobs,
    lines,
    get changes() { return changes },
    get dir() { return dir },
    moveTo: (name: string) => { dir = join(root, name) },
    pass: (ms: number) => { clock = new Date(clock.getTime() + ms) },
    failWith: (error: BackupError | undefined) => { fail = error },
    holdRuns: () => {
      let release = () => {}
      hold = new Promise<void>((resolve) => { release = () => { hold = null; resolve() } })
      return release
    },
  }
}

// Each test clones a PGlite database and reads every table: ~250 ms alone, past vitest's default 5 s under a full parallel run (EKR-175).
describe('the automatic backup', { timeout: 30_000 }, () => {
  it('copies at the first look when there is no checked copy, at the schema of the database, and shows its time', async () => {
    const t = await setup()
    expect(t.backups.view()).toMatchObject({ at: null, running: false, failure: null, dir: t.dir })
    await t.backups.look()
    expect(t.jobs).toHaveLength(1)
    expect(t.jobs[0]).toMatchObject({ version: DATABASE_VERSION, dir: join(t.dir, ownName(new Date('2026-11-13T10:00:00Z'), DATABASE_VERSION)) })
    expect(Object.keys(JSON.parse(t.jobs[0]!.rows as string) as object)).toContain('builtin_files')
    expect(t.backups.view()).toMatchObject({ at: '2026-11-13T10:00:00.000Z', running: false, failure: null })
    expect(t.lines.some((line) => /storage: the backup read the database in \d+ ms/.test(line))).toBe(true)
    expect(t.changes).toBeGreaterThan(0)
  })

  it('copies again only when the newest checked copy is older than a day', async () => {
    const t = await setup()
    await t.backups.look()
    t.pass(23 * HOUR)
    await t.backups.look()
    expect(t.jobs).toHaveLength(1)
    t.pass(2 * HOUR)
    await t.backups.look()
    expect(t.jobs).toHaveLength(2)
  })

  it('keeps the newest copies of the setting', async () => {
    const t = await setup({ keep: 2 })
    for (let day = 0; day < 4; day++) {
      await t.backups.look()
      t.pass(25 * HOUR)
    }
    expect(readdirSync(t.dir)).toEqual([t.jobs[2]!.dir, t.jobs[3]!.dir].map((path) => path.slice(t.dir.length + 1)))
  })

  it('a failed copy removes its folder, keeps the older copies, shows a notice and is retried after an hour', async () => {
    const t = await setup({ keep: 1 })
    await t.backups.look()
    t.pass(25 * HOUR)
    t.failWith(new BackupError('check', 'rows differ: settings has 1 of 2'))
    await t.backups.look()
    expect(existsSync(t.jobs[1]!.dir)).toBe(false)
    expect(existsSync(t.jobs[0]!.dir)).toBe(true)
    expect(t.backups.view().failure).toMatchObject({ code: 'storage.backupCheckFailed' } satisfies Partial<Notice>)
    expect(t.lines.some((line) => line.includes('rows differ: settings has 1 of 2'))).toBe(true)
    t.pass(30 * 60_000)
    await t.backups.look()
    expect(t.jobs).toHaveLength(2)
    t.failWith(new BackupError('copy', 'no space left'))
    t.pass(31 * 60_000)
    await t.backups.look()
    expect(t.jobs).toHaveLength(3)
    expect(t.backups.view().failure).toMatchObject({ code: 'storage.backupFailed' })
    t.failWith(undefined)
    t.pass(HOUR)
    await t.backups.look()
    expect(t.backups.view()).toMatchObject({ failure: null, at: t.backups.view().at })
    expect(readdirSync(t.dir)).toEqual([t.jobs[3]!.dir.slice(t.dir.length + 1)])
  })

  it('copies on request at once, and refuses a second request while one runs', async () => {
    const t = await setup()
    const release = t.holdRuns()
    t.backups.copyNow()
    // The job is pushed only after the copy reads the database, which a loaded run makes slower than the poll's default second.
    await expect.poll(() => t.jobs.length, { timeout: 20_000 }).toBe(1)
    expect(t.backups.view().running).toBe(true)
    expect(() => t.backups.copyNow()).toThrow(NoticeError)
    expect(() => t.backups.copyNow()).toThrow(expect.objectContaining({ notice: { code: 'storage.backupRunning', params: {} } }))
    release()
    await t.backups.idle()
    expect(t.backups.view()).toMatchObject({ running: false, at: '2026-11-13T10:00:00.000Z' })
  })

  it('reads the last copy from the folder of the setting once it changes', async () => {
    const t = await setup()
    await t.backups.look()
    t.moveTo('elsewhere')
    expect(t.backups.view()).toMatchObject({ at: null, dir: t.dir })
  })

  it('shows the failure of the copy made before the schema steps until a copy succeeds', async () => {
    const t = await setup()
    t.backups.failedAtStart({ code: 'storage.backupFailed', params: {} })
    expect(t.backups.view().failure).toMatchObject({ code: 'storage.backupFailed' })
    await t.backups.look()
    expect(t.backups.view().failure).toBeNull()
  })
})

describe('the copy of the rows saved before the schema steps', { timeout: 30_000 }, () => {
  const OLD = DATABASE_VERSION - 1
  const NAME = `even-keel-auto-20261113-095900-v${OLD}`

  it('is made as soon as the service is up, at their schema, and only then the file goes', async () => {
    const t = await setup()
    const file = t.save(NAME, OLD)
    const release = t.holdRuns()
    t.backups.start()
    await expect.poll(() => t.jobs.length, { timeout: 20_000 }).toBe(1)
    expect(t.jobs[0]).toMatchObject({ rows: { file }, version: OLD, dir: join(t.dir, NAME), recorded: [] })
    expect(t.backups.view().running).toBe(true)
    expect(existsSync(file)).toBe(true)
    // Neither the daily look nor the button starts a copy beside it.
    await t.backups.look()
    expect(() => t.backups.copyNow()).toThrow(expect.objectContaining({ notice: { code: 'storage.backupRunning', params: {} } }))
    expect(t.jobs).toHaveLength(1)
    release()
    await t.backups.idle()
    expect(existsSync(file)).toBe(false)
    expect(ownCopies(t.dir).map(({ name, check }) => [name, check?.version])).toEqual([[NAME, OLD]])
    expect(t.lines.some((line) => line.includes(`the copy before the schema steps from ${OLD} is checked in ${join(t.dir, NAME)}`))).toBe(true)
    await t.backups.look()
    expect(t.jobs).toHaveLength(1)
    await t.backups.stop()
  })

  it('cut short by the stop keeps the file, and the next start makes it', async () => {
    const t = await setup()
    const file = t.save(NAME, OLD)
    const release = t.holdRuns()
    t.backups.start()
    await expect.poll(() => t.jobs.length, { timeout: 20_000 }).toBe(1)
    t.failWith(new BackupError('copy', 'the thread ended without an answer'))
    const stopped = t.backups.stop()
    release()
    await stopped
    expect(existsSync(file)).toBe(true)
    expect(existsSync(join(t.dir, NAME))).toBe(false)
    expect(t.backups.view().failure).toBeNull()
    // A crash leaves the half-written folder as well.
    mkdirSync(join(t.dir, NAME), { recursive: true })
    writeFileSync(join(t.dir, NAME, 'half'), '')
    t.failWith(undefined)
    const next = t.again()
    next.start()
    await next.idle()
    expect(existsSync(file)).toBe(false)
    expect(existsSync(join(t.dir, NAME, 'half'))).toBe(false)
    expect(ownCopies(t.dir).map(({ check }) => check?.version)).toEqual([OLD])
    await next.stop()
  })

  it('checked before a crash is not made again, only its file goes', async () => {
    const t = await setup()
    const file = t.save(NAME, OLD)
    written({ rows: '', version: OLD, dir: join(t.dir, NAME) }, new Date('2026-11-13T09:59:30Z'))
    await t.backups.look()
    expect(t.jobs).toEqual([])
    expect(existsSync(file)).toBe(false)
  })

  it('that fails its check keeps the file and shows it until it is made, past a daily copy that succeeds', async () => {
    const t = await setup()
    const file = t.save(NAME, OLD)
    t.failWith(new BackupError('check', 'rows differ'))
    t.backups.start()
    await t.backups.idle()
    expect(existsSync(file)).toBe(true)
    expect(existsSync(join(t.dir, NAME))).toBe(false)
    expect(t.backups.view().failure).toMatchObject({ code: 'storage.backupCheckFailed' })
    expect(t.lines.some((line) => line.includes('rows differ') && line.includes(file))).toBe(true)
    t.failWith(undefined)
    t.pass(5 * 60_000)
    await t.backups.look()
    expect(t.jobs.map(({ version }) => version)).toEqual([OLD, DATABASE_VERSION])
    expect(t.backups.view().failure).toMatchObject({ code: 'storage.backupCheckFailed' })
    t.pass(HOUR)
    await t.backups.look()
    expect(t.backups.view().failure).toBeNull()
    expect(existsSync(file)).toBe(false)
    expect(ownCopies(t.dir).map(({ check }) => check?.version)).toEqual([OLD, DATABASE_VERSION])
    await t.backups.stop()
  })

  it('that failed is tried again by "Make a copy now", before the new copy', async () => {
    const t = await setup()
    t.save(NAME, OLD)
    t.failWith(new BackupError('copy', 'no space left'))
    t.backups.start()
    await t.backups.idle()
    t.failWith(undefined)
    t.backups.copyNow()
    await t.backups.idle()
    expect(t.jobs.map(({ version }) => version)).toEqual([OLD, OLD, DATABASE_VERSION])
    expect(t.backups.view().failure).toBeNull()
    await t.backups.stop()
  })
})

describe('the copy on its own thread', () => {
  it('loads its worker from the sources too, as the e2e service runs them', { timeout: 120_000 }, async () => {
    const db = await memoryDatabase()
    const dir = join(mkdtempSync(join(tmpdir(), 'ek-thread-')), 'copy')
    const check = await copyOnThread({ rows: await rowsTextOf(db), version: DATABASE_VERSION, dir }, new AbortController().signal)
    expect(check.version).toBe(DATABASE_VERSION)
    expect(existsSync(join(dir, CHECK_FILE))).toBe(true)
  })

  it('does not start once the service is stopping', async () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'ek-thread-')), 'copy')
    await expect(copyOnThread({ rows: '{}', version: DATABASE_VERSION, dir }, AbortSignal.abort())).rejects.toThrow(/stopping/)
    expect(existsSync(dir)).toBe(false)
  })
})
