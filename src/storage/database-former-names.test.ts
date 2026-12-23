import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'
import { insertRows, rowsOf } from './copy.js'
import { fixture, readsWhole, schemaOf } from './database.fixture.js'
import { databaseVersion, openDatabase, STEPS } from './database.js'

it('step 102 keeps the names built-in tasks had in other trackers and the way back of a project (BTN-1294)', { timeout: 120_000 }, async () => {
  const frozen = await PGlite.create()
  const made = await openDatabase(undefined, STEPS.slice(0, 100))
  const upgraded = await PGlite.create()
  try {
    await frozen.exec(fixture(102))
    expect(await databaseVersion(frozen)).toBe(102)
    expect(await schemaOf(made)).toEqual(await schemaOf(frozen))
    await readsWhole(frozen, 102, 102)
    await insertRows(made, await rowsOf(frozen))
    expect(await rowsOf(made)).toEqual(await rowsOf(frozen))
    await upgraded.exec(fixture(101))
    await upgraded.exec(STEPS[99]!)
    expect(await schemaOf(upgraded)).toEqual(await schemaOf(made))
    expect((await upgraded.query('select return_key from tracker_imports')).rows).toEqual([{ return_key: null }])
    expect((await upgraded.query('select distinct base from tracker_import_tasks')).rows).toEqual([{ base: null }])
    expect((await upgraded.query('select name from builtin_former_names')).rows).toEqual([])
  } finally {
    await Promise.all([frozen.close(), made.close(), upgraded.close()])
  }
})
