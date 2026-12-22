import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'
import { BuiltinStore } from '../builtin/store.js'
import { insertRows, rowsOf } from './copy.js'
import { ABC, fixture, readsWhole, schemaOf } from './database.fixture.js'
import { openDatabase, STEPS } from './database.js'

it('step 99 gives the built-in tracker’s labels a meaning; the labels before it come up without one (BTN-2279)', { timeout: 120_000 }, async () => {
  const frozen = await PGlite.create()
  const made = await openDatabase(undefined, STEPS.slice(0, 97))
  const upgraded = await PGlite.create()
  const labels = async (db: PGlite) => (await new BuiltinStore(db).labelList(ABC)).map((each) => [each.name, each.meaning, each.fresh, each.total])
  try {
    await frozen.exec(fixture(99))
    expect(await schemaOf(made)).toEqual(await schemaOf(frozen))
    await readsWhole(frozen, 99, 99)
    expect(await labels(frozen)).toEqual([['Question', '', false, 0], ['Bug', '', false, 1], ['Spike', 'a question answered by trying it out', true, 0]])
    await insertRows(made, await rowsOf(frozen))
    expect(await rowsOf(made)).toEqual(await rowsOf(frozen))
    await upgraded.exec(fixture(98))
    await upgraded.exec("insert into builtin_labels (id, project_id, name, color) values ('l0000000-0000-4000-8000-000000000003', '11111111-1111-4111-8111-111111111111', 'Manual', 1)")
    await upgraded.exec(STEPS[96]!)
    expect(await schemaOf(upgraded)).toEqual(await schemaOf(made))
    expect(await labels(upgraded)).toEqual([['Question', '', false, 0], ['Bug', '', false, 1], ['Manual', '', false, 0]])
  } finally {
    await Promise.all([frozen.close(), made.close(), upgraded.close()])
  }
})
