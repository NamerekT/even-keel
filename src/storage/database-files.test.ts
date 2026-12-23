import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'
import { BuiltinFiles } from '../builtin/files.js'
import { BuiltinStore } from '../builtin/store.js'
import { backupDatabase, insertRows, rowsOf } from './copy.js'
import { ABC, fixture, readsWhole, schemaOf } from './database.fixture.js'
import { databaseVersion, openDatabase, STEPS } from './database.js'
import { dataDirOf, filesDirOf, memoryDirOf } from './owner.js'

it('step 32 keeps a built-in task\'s attachments, and a task before it has none', { timeout: 120_000 }, async () => {
  const frozen = await PGlite.create()
  const made = await openDatabase(undefined, STEPS.slice(0, 30))
  const upgraded = await PGlite.create()
  try {
    await frozen.exec(fixture(32))
    expect(await databaseVersion(frozen)).toBe(32)
    expect(await schemaOf(made)).toEqual(await schemaOf(frozen))
    await readsWhole(frozen, 32, 32)
    // Read by hand: the store's own query names the columns of later steps.
    const kept = async (db: PGlite) => (await db.query('select name, size::float8 as size, sha256 from builtin_files')).rows
    expect(await kept(frozen)).toEqual([{ name: 'screenshot.png', size: 68, sha256: 'a'.repeat(64) }])
    await upgraded.exec(fixture(31))
    await upgraded.exec(STEPS[29]!)
    expect(await kept(upgraded)).toEqual([])
  } finally {
    await Promise.all([frozen.close(), made.close(), upgraded.close()])
  }
})

it('step 98 marks the attachments sessions put into a task, none of the ones before it (BTN-2205)', { timeout: 120_000 }, async () => {
  const frozen = await PGlite.create()
  const made = await openDatabase(undefined, STEPS.slice(0, 96))
  const upgraded = await PGlite.create()
  const marks = async (db: PGlite) => (await db.query<{ name: string; by_session: boolean }>('select name, by_session from builtin_files order by name')).rows
  try {
    await frozen.exec(fixture(98))
    expect(await databaseVersion(frozen)).toBe(98)
    expect(await schemaOf(made)).toEqual(await schemaOf(frozen))
    await readsWhole(frozen, 98, 98)
    await insertRows(made, await rowsOf(frozen))
    expect(await rowsOf(made)).toEqual(await rowsOf(frozen))
    await upgraded.exec(fixture(97))
    await upgraded.exec(STEPS[95]!)
    expect(await schemaOf(upgraded)).toEqual(await schemaOf(made))
    expect(await marks(frozen)).toEqual([{ name: 'result.png', by_session: true }, { name: 'screenshot.png', by_session: false }])
    expect(await marks(upgraded)).toEqual([{ name: 'screenshot.png', by_session: false }])
  } finally {
    await Promise.all([frozen.close(), made.close(), upgraded.close()])
  }
})

it('step 104 keeps the size of an attached picture, not read yet on the ones before it (BTN-2255)', { timeout: 120_000 }, async () => {
  const frozen = await PGlite.create()
  const made = await openDatabase(undefined, STEPS.slice(0, 102))
  const upgraded = await PGlite.create()
  const sizes = async (db: PGlite) => (await db.query('select name, width, height from builtin_files order by name')).rows
  try {
    await frozen.exec(fixture(104))
    expect(await databaseVersion(frozen)).toBe(104)
    expect(await schemaOf(made)).toEqual(await schemaOf(frozen))
    await readsWhole(frozen, 104, 104)
    await insertRows(made, await rowsOf(frozen))
    expect(await rowsOf(made)).toEqual(await rowsOf(frozen))
    await upgraded.exec(fixture(103))
    await upgraded.exec(STEPS[101]!)
    expect(await schemaOf(upgraded)).toEqual(await schemaOf(made))
    expect(await sizes(frozen)).toEqual([{ name: 'result.png', width: 1600, height: 900 }, { name: 'screenshot.png', width: null, height: null }])
    expect(await sizes(upgraded)).toEqual([{ name: 'result.png', width: null, height: null }, { name: 'screenshot.png', width: null, height: null }])
  } finally {
    await Promise.all([frozen.close(), made.close(), upgraded.close()])
  }
})

it('a backup carries the attachments\' bytes, and the restored copy serves them', { timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ek-backup-files-'))
  const source = await openDatabase(undefined)
  const sourceFiles = filesDirOf(join(dir, 'even-keel'))
  try {
    const store = new BuiltinStore(source)
    const number = await store.create({ project: ABC, title: 'With a picture' })
    const picture = await new BuiltinFiles(store, sourceFiles).add({ project: ABC, number }, {
      name: 'screen.png', type: 'image/png', bytes: Buffer.from([0x89, 0x50, 0x4e, 0x47]),
    })
    writeFileSync(join(sourceFiles, '.upload-half.tmp'), 'half')
    const copy = join(dir, 'backup')
    await backupDatabase(source, copy, sourceFiles)
    rmSync(sourceFiles, { recursive: true })
    const restored = await openDatabase(dataDirOf(copy))
    try {
      const files = new BuiltinFiles(new BuiltinStore(restored), filesDirOf(copy), () => {})
      const listed = await files.list({ project: ABC, number })
      expect(listed.map((each) => [each.name, each.missing])).toEqual([['screen.png', false]])
      expect(readFileSync(listed[0]!.path)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]))
      expect(listed[0]!.sha256).toBe(picture.sha256)
      expect(await files.sweep(0)).toEqual([])
    } finally {
      await restored.close()
    }
  } finally {
    await source.close()
  }
})

it('a backup carries the memory repositories without git\'s lock files (BTN-1646)', { timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ek-backup-memory-'))
  const source = await openDatabase(undefined)
  const memory = memoryDirOf(join(dir, 'even-keel'))
  try {
    mkdirSync(join(memory, 'p.git', 'refs'), { recursive: true })
    writeFileSync(join(memory, 'p.git', 'HEAD'), 'ref: refs/heads/main\n')
    writeFileSync(join(memory, 'p.git', 'refs', 'main.lock'), 'half')
    const copy = join(dir, 'backup')
    await backupDatabase(source, copy, undefined, memory)
    expect(readFileSync(join(memoryDirOf(copy), 'p.git', 'HEAD'), 'utf8')).toBe('ref: refs/heads/main\n')
    expect(existsSync(join(memoryDirOf(copy), 'p.git', 'refs', 'main.lock'))).toBe(false)
  } finally {
    await source.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
