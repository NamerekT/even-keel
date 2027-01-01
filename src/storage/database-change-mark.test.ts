import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'
import { BuiltinStore } from '../builtin/store.js'
import { ABC, fixture, readsWhole, schemaOf } from './database.fixture.js'
import { databaseVersion, openDatabase, STEPS } from './database.js'

it('step 111 adds a mark moved by every write of the built-in tracker’s tasks (BTN-2808)', { timeout: 120_000 }, async () => {
  const frozen = await PGlite.create()
  const made = await openDatabase(undefined, STEPS.slice(0, 109))
  const upgraded = await PGlite.create()
  try {
    await frozen.exec(fixture(111))
    expect(await databaseVersion(frozen)).toBe(111)
    expect(await schemaOf(made)).toEqual(await schemaOf(frozen))
    await readsWhole(frozen, 111, 111)
    await upgraded.exec(fixture(110))
    await upgraded.exec(STEPS[108]!)
    expect(await schemaOf(upgraded)).toEqual(await schemaOf(made))
    for (const db of [frozen, upgraded]) {
      const store = new BuiltinStore(db)
      const before = await store.changeMark()
      await db.query("update builtin_tasks set title = 'Renamed' where project_id = $1", [ABC])
      expect(await store.changeMark()).not.toBe(before)
    }
  } finally {
    await Promise.all([frozen.close(), made.close(), upgraded.close()])
  }
})
