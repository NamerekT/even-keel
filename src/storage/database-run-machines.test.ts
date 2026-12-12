import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'
import { loadTaskRuns, saveTaskRun } from '../sessions/runs-store.js'
import { taskRun } from '../sessions/runs.js'
import { ABC, fixture, readsWhole, schemaOf } from './database.fixture.js'
import { databaseVersion, openDatabase, STEPS } from './database.js'

const SERVER = '88888888-8888-4888-8888-888888888888'

/** The rows of step 78's columns: today's `loadTaskRuns` reads those of step 95 too. */
const stepRuns = async (db: PGlite) => (await db.query('select task, provider, model, effort, machines from task_runs order by task')).rows

it('step 78 keeps the machines a task is pinned to; the runs before it have none (BTN-1623)', { timeout: 120_000 }, async () => {
  const frozen = await PGlite.create()
  const made = await openDatabase(undefined, STEPS.slice(0, 76))
  const upgraded = await PGlite.create()
  try {
    await frozen.exec(fixture(78))
    expect(await databaseVersion(frozen)).toBe(78)
    expect(await schemaOf(made)).toEqual(await schemaOf(frozen))
    await readsWhole(frozen, 78, 78)
    expect(await stepRuns(frozen)).toEqual([
      { task: 'ABC-2', provider: 'claude', model: 'opus', effort: 'high', machines: null },
      { task: 'ABC-3', provider: null, model: null, effort: 'low', machines: JSON.stringify([SERVER]) },
    ])
    await upgraded.exec(fixture(77))
    await upgraded.exec(STEPS[75]!)
    expect(await schemaOf(upgraded)).toEqual(await schemaOf(made))
    expect(await stepRuns(upgraded)).toEqual([
      { task: 'ABC-2', provider: 'claude', model: 'opus', effort: 'high', machines: null },
      { task: 'ABC-3', provider: null, model: null, effort: 'low', machines: null },
    ])
  } finally {
    await Promise.all([frozen.close(), made.close(), upgraded.close()])
  }
})

it('a pin is saved, replaced and cleared with its run', { timeout: 120_000 }, async () => {
  const db = await openDatabase(undefined)
  try {
    const pinned = { project: ABC, task: 'ABC-1', ...taskRun({ machines: [SERVER, 'other'] }) }
    await saveTaskRun(db, pinned)
    expect(await loadTaskRuns(db)).toEqual([pinned])
    const free = { project: ABC, task: 'ABC-1', ...taskRun({ provider: 'codex' }) }
    await saveTaskRun(db, free)
    expect(await loadTaskRuns(db)).toEqual([free])
  } finally {
    await db.close()
  }
})
