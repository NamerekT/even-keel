import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'
import { forgetProjectRows } from '../chain/store.js'
import { LeakChoices } from '../leaks/choices.js'
import { insertRows, rowsOf } from './copy.js'
import { ABC, fixture, readsWhole, schemaOf } from './database.fixture.js'
import { databaseVersion, openDatabase, STEPS } from './database.js'

it("step 92 keeps a project's postponed and kept leaks, none before it (BTN-2032)", { timeout: 120_000 }, async () => {
  const frozen = await PGlite.create()
  const made = await openDatabase(undefined, STEPS.slice(0, 90))
  const upgraded = await PGlite.create()
  try {
    await frozen.exec(fixture(92))
    expect(await databaseVersion(frozen)).toBe(92)
    expect(await schemaOf(made)).toEqual(await schemaOf(frozen))
    await readsWhole(frozen, 92, 92)
    expect((await LeakChoices.load(frozen)).of(ABC)).toEqual([
      { kind: 'mcp', name: 'browser', choice: 'off', at: '2026-12-07T11:00:00.000Z' },
      { kind: 'mcp', name: 'docs-search', choice: 'postpone', at: '2026-12-07T10:00:00.000Z' },
      { kind: 'skill', name: 'video-planner', choice: 'keep', at: '2026-12-06T09:00:00.000Z' },
    ])
    await insertRows(made, await rowsOf(frozen))
    expect(await rowsOf(made)).toEqual(await rowsOf(frozen))
    await upgraded.exec(fixture(91))
    await upgraded.exec(STEPS[89]!)
    expect(await schemaOf(upgraded)).toEqual(await schemaOf(made))
    expect((await LeakChoices.load(upgraded)).of(ABC)).toEqual([])
    // `forgetProjectRows` clears every table of the current schema, the later steps' among them.
    for (const step of STEPS.slice(90)) await frozen.exec(step)
    await forgetProjectRows(frozen, ABC)
    expect((await LeakChoices.load(frozen)).of(ABC)).toEqual([])
  } finally {
    await Promise.all([frozen.close(), made.close(), upgraded.close()])
  }
})
