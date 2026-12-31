import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'
import { keepSite, keptSites } from '../browser/kept-sites.js'
import { forgetProjectRows } from '../chain/store.js'
import { ABC, fixture, readsWhole, schemaOf, XYZ } from './database.fixture.js'
import { databaseVersion, openDatabase, STEPS } from './database.js'

it('step 110 adds the sites a project keeps signed in, none before it (BTN-2704)', { timeout: 120_000 }, async () => {
  const frozen = await PGlite.create()
  const made = await openDatabase(undefined, STEPS.slice(0, 108))
  const upgraded = await PGlite.create()
  try {
    await frozen.exec(fixture(110))
    expect(await databaseVersion(frozen)).toBe(110)
    expect(await schemaOf(made)).toEqual(await schemaOf(frozen))
    await readsWhole(frozen, 110, 110)
    expect(await keptSites(frozen, ABC)).toEqual(['example.com', 'localhost'])
    await upgraded.exec(fixture(109))
    await upgraded.exec(STEPS[107]!)
    expect(await schemaOf(upgraded)).toEqual(await schemaOf(made))
    expect(await keptSites(upgraded, ABC)).toEqual([])
  } finally {
    await Promise.all([frozen.close(), made.close(), upgraded.close()])
  }
})

it('a mark is kept once, taken back, and goes with its project', { timeout: 120_000 }, async () => {
  const db = await openDatabase(undefined)
  try {
    await keepSite(db, ABC, 'example.com', true)
    await keepSite(db, ABC, 'example.com', true)
    await keepSite(db, ABC, 'example.org', true)
    await keepSite(db, XYZ, 'example.com', true)
    await keepSite(db, ABC, 'example.org', false)
    expect(await keptSites(db, ABC)).toEqual(['example.com'])
    await forgetProjectRows(db, ABC)
    expect(await keptSites(db, ABC)).toEqual([])
    expect(await keptSites(db, XYZ)).toEqual(['example.com'])
  } finally {
    await db.close()
  }
})
