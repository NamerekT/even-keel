import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'
import { emptyChainState } from '../chain/model.js'
import { loadChainState, saveChainState } from '../chain/store.js'
import { notice } from '../notice/notice.js'
import { fixture, readsWhole, schemaOf } from './database.fixture.js'
import { databaseVersion, openDatabase, STEPS } from './database.js'

const PROJECT = '11111111-1111-4111-8111-111111111111'

it('step 109 lets the chain lists keep the branches awaiting deletion on a remote, none before it (BTN-2585)', { timeout: 120_000 }, async () => {
  const frozen = await PGlite.create()
  const made = await openDatabase(undefined, STEPS.slice(0, 107))
  const upgraded = await PGlite.create()
  try {
    await frozen.exec(fixture(109))
    expect(await databaseVersion(frozen)).toBe(109)
    expect(await schemaOf(made)).toEqual(await schemaOf(frozen))
    await readsWhole(frozen, 109, 109)
    expect((await loadChainState(frozen)).branchChecks[PROJECT]).toMatchObject([{ task: 'ABC-1', tries: 1 }])
    await upgraded.exec(fixture(108))
    await upgraded.exec(STEPS[106]!)
    expect(await schemaOf(upgraded)).toEqual(await schemaOf(made))
    expect((await loadChainState(upgraded)).branchChecks).toEqual({})
  } finally {
    await Promise.all([frozen.close(), made.close(), upgraded.close()])
  }
})

it('a branch check is saved and read back', { timeout: 120_000 }, async () => {
  const db = await openDatabase(undefined)
  try {
    const warning = notice('cleanup.originKept', { branch: 'abc-5/task', remote: 'origin' })
    const state = { ...emptyChainState(), branchChecks: { [PROJECT]: [{ task: 'ABC-5', warning, machine: 'pc', tries: 0, due: 5 }] } }
    await saveChainState(db, state)
    expect((await loadChainState(db)).branchChecks).toEqual(state.branchChecks)
  } finally {
    await db.close()
  }
})
