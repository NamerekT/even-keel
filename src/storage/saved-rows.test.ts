import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BuiltinStore } from '../builtin/store.js'
import { CHECK_FILE } from './backup.js'
import { rowsOf } from './copy.js'
import { ABC } from './database.fixture.js'
import { DATABASE_VERSION, databaseVersion, openDatabase, SQLITE_VERSIONS, STEPS, type Db } from './database.js'
import { databaseDirOf, dataDirOf, filesDirOf } from './owner.js'
import { copyOfSaved, savedRows, savedRowsDirOf, saveRowsBeforeSteps, takeStartFailure } from './saved-rows.js'

const OLD = DATABASE_VERSION - 2
const oldSteps = STEPS.slice(0, OLD - SQLITE_VERSIONS)

/** A state folder whose database is at `OLD`. */
async function oldState(fill: (store: BuiltinStore, files: string, db: Db) => Promise<void> = async () => {}) {
  const stateDir = mkdtempSync(join(tmpdir(), 'ek-saved-'))
  const dataDir = dataDirOf(databaseDirOf(stateDir))
  const db = await openDatabase(dataDir, oldSteps)
  await fill(new BuiltinStore(db), filesDirOf(databaseDirOf(stateDir)), db)
  const rows = await rowsOf(db)
  await db.close()
  return { stateDir, dataDir, rows }
}

describe('the rows saved before the schema steps', { timeout: 120_000 }, () => {
  it('are written whole with their schema version before the steps, and no copy is made then', async () => {
    const lines: string[] = []
    const { stateDir, dataDir, rows } = await oldState()
    const db = await openDatabase(dataDir, STEPS, saveRowsBeforeSteps(stateDir, (line) => lines.push(line)))
    expect(await databaseVersion(db)).toBe(DATABASE_VERSION)
    await db.close()
    const [saved, ...others] = savedRows(stateDir)
    expect(others).toEqual([])
    expect(saved).toMatchObject({ version: OLD, name: expect.stringMatching(new RegExp(`^even-keel-auto-\\d{8}-\\d{6}-v${OLD}$`)) })
    expect(JSON.parse(readFileSync(saved!.file, 'utf8'))).toEqual({ version: OLD, rows })
    if (process.platform !== 'win32') expect(statSync(saved!.file).mode & 0o777).toBe(0o600)
    expect(existsSync(join(stateDir, 'backups'))).toBe(false)
    expect(takeStartFailure()).toBeNull()
    expect(lines).toEqual([expect.stringContaining(`the rows before the schema steps from ${OLD} are saved in ${saved!.file}`)])
  })

  it('are not saved for a database at the current schema', async () => {
    const stateDir = mkdtempSync(join(tmpdir(), 'ek-saved-'))
    const dataDir = dataDirOf(databaseDirOf(stateDir))
    await (await openDatabase(dataDir)).close()
    await (await openDatabase(dataDir, STEPS, saveRowsBeforeSteps(stateDir, () => {}))).close()
    expect(savedRows(stateDir)).toEqual([])
  })

  it('that cannot be written do not stop the steps, and leave the notice for the service once', async () => {
    const { stateDir, dataDir } = await oldState()
    writeFileSync(savedRowsDirOf(stateDir), 'a file where the folder would be')
    const db = await openDatabase(dataDir, STEPS, saveRowsBeforeSteps(stateDir, () => {}))
    expect(await databaseVersion(db)).toBe(DATABASE_VERSION)
    await db.close()
    expect(takeStartFailure()).toMatchObject({ code: 'storage.backupFailed' })
    expect(takeStartFailure()).toBeNull()
  })

  it('are kept once when the start is tried again on the same rows, and again when the rows changed', async () => {
    const { stateDir, dataDir } = await oldState()
    let clock = new Date('2026-12-23T10:00:00Z')
    const before = saveRowsBeforeSteps(stateDir, () => {}, () => clock)
    const broken = [...oldSteps, 'select no_such_column', 'select 1']
    await expect(openDatabase(dataDir, broken, before)).rejects.toThrow(/no_such_column/)
    clock = new Date('2026-12-23T10:01:00Z')
    writeFileSync(join(savedRowsDirOf(stateDir), 'half.json.1.tmp'), 'half')
    await expect(openDatabase(dataDir, broken, before)).rejects.toThrow(/no_such_column/)
    expect(readdirSync(savedRowsDirOf(stateDir))).toEqual([`even-keel-auto-20261223-100000-v${OLD}.json`])
    const db = await openDatabase(dataDir, oldSteps)
    await new BuiltinStore(db).create({ project: ABC, title: 'Written between' })
    await db.close()
    clock = new Date('2026-12-23T10:02:00Z')
    await expect(openDatabase(dataDir, broken, before)).rejects.toThrow(/no_such_column/)
    expect(savedRows(stateDir).map(({ name }) => name)).toEqual([`even-keel-auto-20261223-100000-v${OLD}`, `even-keel-auto-20261223-100200-v${OLD}`])
  })

  it('of a newer schema than this code knows are left alone', () => {
    const stateDir = mkdtempSync(join(tmpdir(), 'ek-saved-'))
    mkdirSync(savedRowsDirOf(stateDir))
    writeFileSync(join(savedRowsDirOf(stateDir), `even-keel-auto-20261223-100000-v${DATABASE_VERSION + 1}.json`), '{}')
    writeFileSync(join(savedRowsDirOf(stateDir), 'notes.json'), '{}')
    expect(savedRows(stateDir)).toEqual([])
  })

  it('become a checked copy without the service, which opens at the old schema; the file stays', async () => {
    // The attachment is written by hand: the store's own queries name the columns of later steps.
    const { stateDir, dataDir } = await oldState(async (store, files, db) => {
      const bytes = Buffer.from('kept')
      const sha256 = createHash('sha256').update(bytes).digest('hex')
      await store.create({ project: ABC, title: 'With files' })
      mkdirSync(files, { recursive: true })
      writeFileSync(join(files, sha256), bytes)
      await db.query(
        `insert into builtin_files (id, task_id, name, type, size, sha256, at) select 'f1', id, 'kept.txt', 'text/plain', $1, $2, created_at from builtin_tasks`,
        [bytes.length, sha256],
      )
    })
    await (await openDatabase(dataDir, STEPS, saveRowsBeforeSteps(stateDir, () => {}))).close()
    const [saved] = savedRows(stateDir)
    const dir = join(stateDir, 'by-hand')
    const check = await copyOfSaved(saved!.file, dir, stateDir)
    expect(check).toMatchObject({ version: OLD, files: 1 })
    expect(existsSync(join(dir, CHECK_FILE))).toBe(true)
    expect(existsSync(saved!.file)).toBe(true)
    const restored = await openDatabase(dataDirOf(dir), oldSteps)
    expect(await databaseVersion(restored)).toBe(OLD)
    expect((await restored.query('select name from builtin_files')).rows).toEqual([{ name: 'kept.txt' }])
    await restored.close()
    await expect(copyOfSaved(join(stateDir, 'missing.json'), join(stateDir, 'other'), stateDir)).rejects.toThrow(/missing\.json/)
  })
})
