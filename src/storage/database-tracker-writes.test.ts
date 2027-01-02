import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'
import { ExportRecords } from '../builtin/export-store.js'
import { fixture, readsWhole, schemaOf } from './database.fixture.js'
import { databaseVersion, openDatabase, STEPS } from './database.js'

it('step 112 adds the writes of a copy into another tracker, none before it (BTN-2827)', { timeout: 120_000 }, async () => {
  const frozen = await PGlite.create()
  const made = await openDatabase(undefined, STEPS.slice(0, 110))
  const upgraded = await PGlite.create()
  try {
    await frozen.exec(fixture(112))
    expect(await databaseVersion(frozen)).toBe(112)
    expect(await schemaOf(made)).toEqual(await schemaOf(frozen))
    await readsWhole(frozen, 112, 112)
    expect(await new ExportRecords(frozen).writeLog('example-github').after(0)).toEqual([1_795_000_000_000, 1_795_000_001_000])
    await upgraded.exec(fixture(111))
    await upgraded.exec(STEPS[109]!)
    expect(await schemaOf(upgraded)).toEqual(await schemaOf(made))
    expect(await new ExportRecords(upgraded).writeLog('example-github').after(0)).toEqual([])
  } finally {
    await Promise.all([frozen.close(), made.close(), upgraded.close()])
  }
})

it('a write forgets those no window holds, of its own profile only', { timeout: 120_000 }, async () => {
  const db = await openDatabase(undefined)
  try {
    const records = new ExportRecords(db)
    const [first, second] = [records.writeLog('first'), records.writeLog('second')]
    await second.add(1_000, 0)
    await first.add(1_000, 0)
    await first.add(5_000, 1_000)
    expect(await first.after(0)).toEqual([5_000])
    expect(await second.after(0)).toEqual([1_000])
    expect(await first.after(5_000)).toEqual([])
  } finally {
    await db.close()
  }
})
