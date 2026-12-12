import { PGlite } from '@electric-sql/pglite'
import { describe, expect, it } from 'vitest'
import { parseConfig, runSettings, type EvenKeelConfig } from '../config.js'
import { runChoice } from '../sessions/launch.js'
import { loadTaskRuns } from '../sessions/runs-store.js'
import { fileOf } from '../settings/file.js'
import { prepareSettings } from '../settings/import.js'
import { movePendingProfiles } from '../settings/pending-profiles.js'
import { mirrorDefinitions, readSettings } from '../settings/store.js'
import { insertRows, rowsOf } from './copy.js'
import { ABC, fixture, readsWhole, schemaOf, XYZ } from './database.fixture.js'
import { databaseVersion, openDatabase, STEPS, type Db } from './database.js'
import { stateValue } from './service-state.js'

const STEP = STEPS[92]!
const SERVER = '88888888-8888-4888-8888-888888888888'
const NONE = { profile: null, account: null, provider: null, model: null, effort: null, window: null, prompt: null }
const config = async (db: Db): Promise<EvenKeelConfig> => parseConfig(fileOf(await readSettings(db)))

describe('step 95: launch profiles (BTN-2104)', { timeout: 120_000 }, () => {
  it('makes the tables of the frozen sample and reads its rows', async () => {
    const frozen = await PGlite.create()
    const made = await openDatabase(undefined, STEPS.slice(0, 93))
    const upgraded = await PGlite.create()
    try {
      await frozen.exec(fixture(95))
      expect(await databaseVersion(frozen)).toBe(95)
      expect(await schemaOf(made)).toEqual(await schemaOf(frozen))
      await readsWhole(frozen, 95, 95)
      await insertRows(made, await rowsOf(frozen))
      expect(await rowsOf(made)).toEqual(await rowsOf(frozen))
      await upgraded.exec(fixture(94))
      await upgraded.exec(STEP)
      expect(await schemaOf(upgraded)).toEqual(await schemaOf(made))
      expect(await loadTaskRuns(frozen)).toEqual([
        { ...NONE, project: ABC, task: 'ABC-2', provider: 'codex', model: 'gpt-example', effort: 'high', window: 200_000, prompt: 'Be brief.', account: { provider: 'codex', key: 'codex-2' } },
        { ...NONE, project: ABC, task: 'ABC-3', profile: '88888888-aaaa-4888-8888-000000000001', machines: [SERVER] },
      ])
    } finally {
      await Promise.all([frozen.close(), made.close(), upgraded.close()])
    }
  })

  it('puts the replaced settings aside and the start makes profiles and runs of them, once', async () => {
    const db = await PGlite.create()
    try {
      await db.exec(fixture(94))
      await db.exec(`
        insert into setting_definitions (key, kind, spec, default_value, scopes, qualifier, task_label) values ('autoCompactWindow', 'integer', '{}', 'null', 'global,project', null, null);
        insert into setting_values (key, project_id, qualifier, value, updated_at, updated_by) values
          ('autoCompactWindow', null, '', '300000', '2026-11-13T09:00:00.000Z', 'page'),
          ('autoCompactWindow', '${ABC}', '', 'null', '2026-11-13T09:00:00.000Z', 'page');
      `)
      const before = (await readSettings(db)).rows
      await db.exec(STEP)
      const pending = (await stateValue(db, 'profiles.pending')) as { key: string }[]
      expect(pending).toEqual(before.filter((row) => ['autoCompactWindow', 'modelPrompts', 'models'].includes(row.key)).map((row) => expect.objectContaining(row)))
      const left = await db.query("select key from setting_definitions where key in ('models', 'modelPrompts', 'autoCompactWindow')")
      expect(left.rows).toEqual([])

      await mirrorDefinitions(db)
      const log: string[] = []
      await movePendingProfiles(db, (line) => log.push(line), () => null)
      expect(await stateValue(db, 'profiles.pending')).toBeUndefined()
      const now = await config(db)
      expect(now.profiles.map(({ id: _, ...rest }) => rest)).toEqual([
        { name: 'Claude | opus', provider: 'claude', model: 'opus', effort: null, window: 300_000, prompt: null },
        { name: 'OpenCode | opencode/big-pickle', provider: 'opencode', model: 'opencode/big-pickle', effort: null, window: null, prompt: null },
        { name: 'Claude | sonnet', provider: 'claude', model: 'sonnet', effort: null, window: null, prompt: 'First.' },
      ])
      expect([now.profile, now.settings[ABC]!.profile, now.settings[XYZ]!.profile]).toEqual([now.profiles[0]!.id, now.profiles[2]!.id, null])
      // Every other row stays as it was.
      const kept = (await readSettings(db)).rows.filter((row) => !['profile', 'profiles'].includes(row.key))
      expect(kept).toEqual(before.filter((row) => !['autoCompactWindow', 'modelPrompts', 'models'].includes(row.key)))

      const runs = new Map((await loadTaskRuns(db)).map((run) => [run.task, run]))
      expect(runs.get('ABC-2')).toEqual({ ...NONE, project: ABC, task: 'ABC-2', provider: 'claude', model: 'opus', effort: 'high' })
      expect(runs.get('ABC-3')).toEqual({ ...NONE, project: ABC, task: 'ABC-3', effort: 'low', machines: [SERVER] })
      expect(runChoice(runs.get('ABC-2'), runSettings(now, ABC), () => true)).toMatchObject({ provider: 'claude', account: 'global', model: 'opus', effort: 'high', window: null, extra: null })
      expect(log).toHaveLength(1)
      await movePendingProfiles(db, (line) => log.push(line), () => null)
      expect(await config(db)).toEqual(now)
      expect(log).toHaveLength(1)
    } finally {
      await db.close()
    }
  })

  it('a database the config was never moved into puts nothing aside: its file has the settings still', async () => {
    const db = await PGlite.create()
    try {
      await db.exec(fixture(94))
      await db.exec("delete from service_state where name = 'config.imported'")
      await db.exec(STEP)
      expect(await stateValue(db, 'profiles.pending')).toBeUndefined()
    } finally {
      await db.close()
    }
  })

  it('a start on the database of before does it whole, default models of an untouched install included', async () => {
    const db = await PGlite.create()
    try {
      await db.exec(fixture(94))
      await db.exec("delete from setting_values where key in ('models', 'modelPrompts'); delete from task_runs")
      await db.exec(STEP)
      await prepareSettings({ db, file: '/nonexistent/even-keel.config.json', log: () => {} })
      const now = await config(db)
      expect(now.profiles).toEqual([{ id: now.profile, name: 'Claude | opus', provider: 'claude', model: 'opus', effort: null, window: null, prompt: null }])
    } finally {
      await db.close()
    }
  })
})
