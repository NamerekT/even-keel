import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'
import { insertRows, rowsOf } from './copy.js'
import { fixture, readsWhole, schemaOf } from './database.fixture.js'
import { databaseVersion, openDatabase, STEPS } from './database.js'

it('step 101 keeps the moments the chats are listed by, an active chat starting with its last event (BTN-2271)', { timeout: 120_000 }, async () => {
  const frozen = await PGlite.create()
  const made = await openDatabase(undefined, STEPS.slice(0, 99))
  const upgraded = await PGlite.create()
  try {
    await frozen.exec(fixture(101))
    expect(await databaseVersion(frozen)).toBe(101)
    expect(await schemaOf(made)).toEqual(await schemaOf(frozen))
    await readsWhole(frozen, 101, 101)
    await insertRows(made, await rowsOf(frozen))
    expect(await rowsOf(made)).toEqual(await rowsOf(frozen))
    await upgraded.exec(fixture(100))
    await upgraded.exec(STEPS[98]!)
    expect(await schemaOf(upgraded)).toEqual(await schemaOf(made))
    const moments = await upgraded.query('select id, raised_at from raised_moments order by id')
    const active = await upgraded.query('select id, last_at as raised_at from chats where archived_at is null order by id')
    const archived = await upgraded.query('select id from chats where archived_at is not null')
    expect(moments.rows).toEqual(active.rows)
    expect(moments.rows.length).toBeGreaterThan(0)
    expect(archived.rows.length).toBeGreaterThan(0)
  } finally {
    await Promise.all([frozen.close(), made.close(), upgraded.close()])
  }
})
