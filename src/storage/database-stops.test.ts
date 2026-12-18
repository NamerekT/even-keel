import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'
import { emptyChainState } from '../chain/model.js'
import { loadChainState, saveChainState } from '../chain/store.js'
import { fixture, readsWhole, schemaOf } from './database.fixture.js'
import { databaseVersion, openDatabase, STEPS } from './database.js'

const PROJECT = '11111111-1111-4111-8111-111111111111'

it('step 96 lets the chain lists keep the stop blocks of a chain, none before it (BTN-980)', { timeout: 120_000 }, async () => {
  const frozen = await PGlite.create()
  const made = await openDatabase(undefined, STEPS.slice(0, 94))
  const upgraded = await PGlite.create()
  try {
    await frozen.exec(fixture(96))
    expect(await databaseVersion(frozen)).toBe(96)
    expect(await schemaOf(made)).toEqual(await schemaOf(frozen))
    await readsWhole(frozen, 96, 96)
    expect((await loadChainState(frozen)).stops).toEqual({
      [PROJECT]: [{ id: '99999999-aaaa-4999-8999-000000000001', before: 'ABC-3', milestone: null, until: '2026-12-19T08:00:00.000Z' }],
    })
    await upgraded.exec(fixture(95))
    await upgraded.exec(STEPS[93]!)
    expect(await schemaOf(upgraded)).toEqual(await schemaOf(made))
    expect((await loadChainState(upgraded)).stops).toEqual({})
  } finally {
    await Promise.all([frozen.close(), made.close(), upgraded.close()])
  }
})

it('a stop is saved and read back', { timeout: 120_000 }, async () => {
  const db = await openDatabase(undefined)
  try {
    const state = { ...emptyChainState(), stops: { [PROJECT]: [{ id: 'a', before: null, milestone: 'v1', until: '2026-12-19T08:00:00.000Z', reached: '2026-12-18T20:00:00.000Z' }] } }
    await saveChainState(db, state)
    expect((await loadChainState(db)).stops).toEqual(state.stops)
  } finally {
    await db.close()
  }
})
