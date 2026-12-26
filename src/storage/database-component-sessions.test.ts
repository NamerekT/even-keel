import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'
import { listComponents } from '../builtin/components.js'
import { insertRows, rowsOf } from './copy.js'
import { ABC, fixture, readsWhole, schemaOf } from './database.fixture.js'
import { databaseVersion, openDatabase, STEPS } from './database.js'

const freshOf = async (db: PGlite) => (await listComponents(db, ABC)).map((each) => [each.name, each.fresh, each.madeFor])

it('step 108 keeps which components a session made; those from before are a person’s (BTN-2514)', { timeout: 120_000 }, async () => {
  const frozen = await PGlite.create()
  const made = await openDatabase(undefined, STEPS.slice(0, 106))
  const upgraded = await PGlite.create()
  try {
    await frozen.exec(fixture(108))
    expect(await databaseVersion(frozen)).toBe(108)
    expect(await schemaOf(made)).toEqual(await schemaOf(frozen))
    await readsWhole(frozen, 108, 108)
    await insertRows(made, await rowsOf(frozen))
    expect(await freshOf(made)).toEqual([['Docs', true, null], ['Parser', false, null]])
    await upgraded.exec(fixture(107))
    await upgraded.exec(STEPS[105]!)
    expect(await schemaOf(upgraded)).toEqual(await schemaOf(made))
    expect(await freshOf(upgraded)).toEqual([['Docs', false, null], ['Parser', false, null]])
  } finally {
    await Promise.all([frozen.close(), made.close(), upgraded.close()])
  }
})
