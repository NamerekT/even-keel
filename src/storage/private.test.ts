import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { openMachineDatabase } from '../link/machine-store.js'
import { Backups } from './backup-schedule.js'
import { checkCopy, closeCopies, makeCopy, ownName } from './backup.js'
import { backupDatabase, rowsTextOf } from './copy.js'
import { DATABASE_VERSION, openDatabase } from './database.js'
import { memoryDatabase } from './memory.js'
import { dataDirOf, openStateDatabase } from './owner.js'
import { exportState } from './state-files.js'

// Copies and the working folders hold keys and tokens in the clear: nothing in them is for another user (BTN-2687).

/** The modes of the folder a database is opened in, or a copy is copied into, as the write starts. */
const written = vi.hoisted(() => [] as { path: string; mode: number }[])

vi.mock('./database.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('./database.js')>()
  return {
    ...original,
    openDatabase: (async (dataDir, ...rest) => {
      // A state database lies in `pgdata/` of the folder that closes it.
      if (dataDir !== undefined) written.push({ path: dataDir, mode: modeOf(dataDir.endsWith('pgdata') ? dirname(dataDir) : dataDir) })
      return original.openDatabase(dataDir, ...rest)
    }) satisfies typeof original.openDatabase,
  }
})

// A folder under `stubborn` stands for one on a disk without permissions: made open whatever mode is asked, and
// refusing chmod.
vi.mock('node:fs', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:fs')>()
  return {
    ...original,
    mkdirSync: (path: string, options?: Parameters<typeof original.mkdirSync>[1]) => {
      const made = original.mkdirSync(path, options)
      if (path.includes('stubborn') && typeof options === 'object' && options?.mode === 0o700) original.chmodSync(path, 0o755)
      return made
    },
    chmodSync: (path: string, mode: number) => {
      if (path.includes('stubborn')) throw new Error('EPERM: operation not permitted')
      original.chmodSync(path, mode)
    },
    cpSync: (from: string, to: string, options: Parameters<typeof original.cpSync>[2]) => {
      original.cpSync(from, to, options)
      const trial = /^.*\/trial(?=\/|$)/.exec(to)?.[0]
      if (trial !== undefined) written.push({ path: to, mode: modeOf(trial) })
    },
  }
})

const real = await vi.importActual<typeof import('node:fs')>('node:fs')
const modeOf = (path: string) => statSync(path, { throwIfNoEntry: false })?.mode! & 0o777
const others = (path: string) => modeOf(path) & 0o077
const folder = (name: string) => mkdtempSync(join(tmpdir(), `ek-${name}-`))

/** A folder as an earlier version left it: open to the group and to everyone. */
function openFolder(path: string): string {
  mkdirSync(path, { recursive: true })
  real.chmodSync(path, 0o775)
  return path
}

describe.skipIf(process.platform === 'win32')('what holds the secrets is the owner’s only', () => {
  let umask: number
  beforeAll(() => {
    umask = process.umask(0o002)
  })
  afterAll(() => {
    process.umask(umask)
  })

  it('an automatic copy, from before its first byte, and it still restores', { timeout: 120_000 }, async () => {
    const root = folder('private-copy')
    const dir = join(root, 'copy')
    const db = await memoryDatabase()
    written.length = 0
    await makeCopy({ rows: await rowsTextOf(db), version: DATABASE_VERSION, dir })
    expect(written.map((each) => each.mode & 0o077)).toEqual([0])
    expect(others(dir)).toBe(0)
    const restored = await openDatabase(dataDirOf(dir))
    await restored.close()
  })

  it('a hand copy, into a new folder and into an empty one the user made', { timeout: 120_000 }, async () => {
    const root = folder('private-hand')
    const db = await memoryDatabase()
    const empty = openFolder(join(root, 'empty'))
    written.length = 0
    await backupDatabase(db, join(root, 'new'))
    await backupDatabase(db, empty)
    expect(written.map((each) => each.mode & 0o077)).toEqual([0, 0])
    expect(others(join(root, 'new'))).toBe(0)
    expect(others(empty)).toBe(0)
  })

  it('the trial restore’s folder, whatever mode the copy has', { timeout: 120_000 }, async () => {
    const root = folder('private-trial')
    const dir = join(root, 'copy')
    const db = await memoryDatabase()
    const { tables } = await makeCopy({ rows: await rowsTextOf(db), version: DATABASE_VERSION, dir })
    chmodSync(dir, 0o755)
    written.length = 0
    await checkCopy(dir, DATABASE_VERSION, tables, join(root, 'trial'))
    expect(written.map((each) => each.mode & 0o077)).toEqual([0])
  })

  it('the copies left from before, not the folder they are in nor others’ folders', () => {
    const dir = openFolder(join(folder('private-old'), 'backups'))
    const own = openFolder(join(dir, ownName(new Date('2026-01-01T00:00:00Z'), DATABASE_VERSION)))
    const hand = openFolder(join(dir, 'by-hand'))
    expect(closeCopies(dir)).toBeNull()
    expect(others(own)).toBe(0)
    expect(modeOf(hand)).toBe(0o775)
    expect(modeOf(dir)).toBe(0o775)
  })

  it('the state database’s folder and the machine’s database', { timeout: 120_000 }, async () => {
    const root = folder('private-work')
    const state = openFolder(join(root, 'even-keel'))
    written.length = 0
    const opened = await openStateDatabase(state)
    await opened.close()
    const machine = await openMachineDatabase(join(root, 'machine'))
    await machine.close()
    expect(written.map((each) => each.mode & 0o077)).toEqual([0, 0])
    expect(others(state)).toBe(0)
    expect(others(join(root, 'machine'))).toBe(0)
  })

  it('an export: a new folder whole, and in a folder with other things its own files only', { timeout: 120_000 }, async () => {
    const root = folder('private-export')
    const db = await memoryDatabase()
    await exportState(db, join(root, 'new'))
    expect(others(join(root, 'new'))).toBe(0)

    const used = openFolder(join(root, 'used'))
    writeFileSync(join(used, 'note.txt'), 'theirs')
    await exportState(db, used)
    expect(modeOf(used)).toBe(0o775)
    for (const name of readdirSync(used).filter((each) => each !== 'note.txt')) expect(others(join(used, name)), name).toBe(0)
  })

  it('a copy is made where the folder cannot be closed, and the log has one line', { timeout: 120_000 }, async () => {
    const dir = openFolder(join(folder('private-stubborn'), 'stubborn'))
    const db = await memoryDatabase()
    const lines: string[] = []
    const backups = new Backups({
      db,
      files: join(dir, 'files'),
      settings: () => ({ dir, keep: 3 }),
      run: (job) => makeCopy(job),
      log: (line) => lines.push(line),
      changed: () => {},
    })
    backups.copyNow()
    await backups.idle()
    expect(existsSync(join(dir, readdirSync(dir)[0]!, 'check.json'))).toBe(true)
    expect(lines.filter((line) => line.includes('readable by other users'))).toHaveLength(1)
  })

  it('the service closes the old copies as it starts', async () => {
    const dir = openFolder(join(folder('private-start'), 'backups'))
    const own = openFolder(join(dir, ownName(new Date('2026-01-01T00:00:00Z'), DATABASE_VERSION)))
    const backups = new Backups({
      db: await memoryDatabase(),
      files: join(dir, 'files'),
      settings: () => ({ dir, keep: 3 }),
      run: (job) => makeCopy(job),
      log: () => {},
      changed: () => {},
    })
    backups.start()
    expect(others(own)).toBe(0)
    await backups.stop()
  })
})
