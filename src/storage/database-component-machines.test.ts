import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'
import { insertRows, rowsOf } from './copy.js'
import { ABC, fixture, readsWhole, schemaOf } from './database.fixture.js'
import { databaseVersion, openDatabase, STEPS } from './database.js'

// Read by hand: today's `listComponents` needs step 108's columns.
const machinesOf = async (db: PGlite) => {
  const { rows } = await db.query<{ name: string; machines: string | null }>('select name, machines from builtin_components where project_id = $1 order by lower(name)', [ABC])
  return rows.map((each) => [each.name, each.machines === null ? [] : (JSON.parse(each.machines) as string[])])
}

it('step 107 keeps where the tasks of a component run; those from before run anywhere (BTN-2512)', { timeout: 120_000 }, async () => {
  const frozen = await PGlite.create()
  const made = await openDatabase(undefined, STEPS.slice(0, 105))
  const upgraded = await PGlite.create()
  try {
    await frozen.exec(fixture(107))
    expect(await databaseVersion(frozen)).toBe(107)
    expect(await schemaOf(made)).toEqual(await schemaOf(frozen))
    await readsWhole(frozen, 107, 107)
    await insertRows(made, await rowsOf(frozen))
    expect(await machinesOf(made)).toEqual([['Docs', []], ['Parser', ['os:windows', '88888888-8888-4888-8888-888888888888']]])
    await upgraded.exec(fixture(106))
    await upgraded.exec(STEPS[104]!)
    expect(await schemaOf(upgraded)).toEqual(await schemaOf(made))
    expect(await machinesOf(upgraded)).toEqual([['Docs', []], ['Parser', []]])
  } finally {
    await Promise.all([frozen.close(), made.close(), upgraded.close()])
  }
})
