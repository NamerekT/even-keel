import { PGlite } from '@electric-sql/pglite'
import { describe, expect, it } from 'vitest'
import { currentConfig, manualKept } from './migrations.js'
import { SCHEMA_VERSION } from './schema.js'
import { STEPS, databaseVersion } from './database.js'
import { fixture } from './database.fixture.js'

describe('model prompt pattern migration', () => {
  it('reads the frozen database v16 whole with its migrated model prompts', async () => {
    const db = await PGlite.create()
    try {
      await db.exec(fixture(16))
      expect(await databaseVersion(db)).toBe(16)
      const { rows } = await db.query<{ value: string }>("select value from setting_values where key = 'modelPrompts'")
      expect(Object.entries(JSON.parse(rows[0]!.value))).toEqual([['* | sonnet', 'First.'], ['* | gpt-sol', 'Second.']])
    } finally {
      await db.close()
    }
  })

  it('moves legacy model keys, in order, and leaves current patterns intact', () => {
    const old = { version: 16, projects: [], models: { claude: 'sonnet' }, modelPrompts: { sonnet: 'First.', Codex: 'Second.', SONNET: 'Third.' } }
    const patterns = { ...old, version: 17, modelPrompts: { '* | sonnet': 'First.', '* | Codex': 'Second.', '* | SONNET': 'Third.' } }
    const current = manualKept({
      version: SCHEMA_VERSION,
      cli: { claude: 'checked', codex: 'checked', opencode: 'checked', copilot: 'checked' },
      projects: [],
      profiles: [{ id: 'one', name: 'Claude | sonnet', provider: 'claude', model: 'sonnet', effort: null, window: null, prompt: 'First.\n\nThird.' }],
      profile: 'one',
    })
    const moved = (raw: object) => currentConfig(raw, undefined, () => 'one')
    expect(moved(old)).toEqual(current)
    expect(moved(patterns)).toEqual(current)
    expect(moved(current as object)).toEqual(current)
    expect(moved({ ...old, version: 1 })).toEqual(current)
  })

  it('upgrades the stored setting without changing its writer metadata or row order', async () => {
    const db = await PGlite.create()
    try {
      await db.exec(fixture(15))
      await db.exec("insert into setting_definitions (key, kind, spec, default_value, scopes) values ('modelPrompts', 'json', '{}', '{}', 'global') on conflict do nothing")
      await db.query("insert into setting_values (key, project_id, qualifier, value, updated_at, updated_by) values ('modelPrompts', null, '', $1, '2026-10-01', 'hand')", [JSON.stringify({ sonnet: 'First.', 'gpt-sol': 'Second.' })])
      await db.exec(STEPS[13] ?? '')
      const { rows } = await db.query<{ value: string; updated_at: string; updated_by: string }>("select value, updated_at, updated_by from setting_values where key = 'modelPrompts'")
      expect(Object.entries(JSON.parse(rows[0]!.value))).toEqual([['* | sonnet', 'First.'], ['* | gpt-sol', 'Second.']])
      expect(rows[0]).toMatchObject({ updated_at: '2026-10-01', updated_by: 'hand' })
    } finally {
      await db.close()
    }
  })
})
