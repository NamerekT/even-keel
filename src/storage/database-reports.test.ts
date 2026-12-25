import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'
import { insertRows, rowsOf } from './copy.js'
import { fixture, readsWhole, schemaOf } from './database.fixture.js'
import { databaseVersion, openDatabase, STEPS } from './database.js'

it('step 106 adds the reports of a project and what they are made of (BTN-2430)', { timeout: 120_000 }, async () => {
  const frozen = await PGlite.create()
  const made = await openDatabase(undefined, STEPS.slice(0, 104))
  const upgraded = await PGlite.create()
  try {
    await frozen.exec(fixture(106))
    expect(await databaseVersion(frozen)).toBe(106)
    expect(await schemaOf(made)).toEqual(await schemaOf(frozen))
    await readsWhole(frozen, 106, 106)
    await insertRows(made, await rowsOf(frozen))
    expect(await rowsOf(made)).toEqual(await rowsOf(frozen))
    await upgraded.exec(fixture(105))
    await upgraded.exec(STEPS[103]!)
    expect(await schemaOf(upgraded)).toEqual(await schemaOf(made))
  } finally {
    await Promise.all([frozen.close(), made.close(), upgraded.close()])
  }
})
