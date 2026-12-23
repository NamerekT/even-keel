import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'
import { insertRows, rowsOf } from './copy.js'
import { fixture, readsWhole, schemaOf } from './database.fixture.js'
import { databaseVersion, openDatabase, STEPS } from './database.js'

it('step 103 adds the hints of a local site seen or closed (BTN-2225)', { timeout: 120_000 }, async () => {
  const frozen = await PGlite.create()
  const made = await openDatabase(undefined, STEPS.slice(0, 101))
  const upgraded = await PGlite.create()
  try {
    await frozen.exec(fixture(103))
    expect(await databaseVersion(frozen)).toBe(103)
    expect(await schemaOf(made)).toEqual(await schemaOf(frozen))
    await readsWhole(frozen, 103, 103)
    await insertRows(made, await rowsOf(frozen))
    expect(await rowsOf(made)).toEqual(await rowsOf(frozen))
    await upgraded.exec(fixture(102))
    await upgraded.exec(STEPS[100]!)
    expect(await schemaOf(upgraded)).toEqual(await schemaOf(made))
  } finally {
    await Promise.all([frozen.close(), made.close(), upgraded.close()])
  }
})
