import type { PGlite } from '@electric-sql/pglite'
import { beforeEach, describe, expect, it } from 'vitest'
import { ConfigStore } from './config-store.js'
import { settingsDrafts } from './event-log/watch.js'
import { projectDefaults } from './settings/expectations.fixture.js'
import { fileOf } from './settings/file.js'
import { importConfig } from './settings/import.js'
import { mirrorDefinitions, putSettings, readSettings } from './settings/store.js'
import { Writes } from './storage/database.js'
import { memoryDatabase } from './storage/memory.js'
import { SCHEMA_VERSION } from './storage/schema.js'

/** On Huly unless the fields name another tracker: the import stores every project's tracker (BTN-345). */
const abc = (fields: Record<string, unknown> = {}) => ({ id: 'id-abc', key: 'ABC', tracker: 'huly', repo: 'C:\\abc', ...fields })
const xyz = (fields: Record<string, unknown> = {}) => ({ id: 'id-xyz', key: 'XYZ', tracker: 'huly', repo: 'C:\\xyz', ...fields })

describe('ConfigStore', { timeout: 30_000 }, () => {
  let db: PGlite
  let writes: Writes
  let warnings: string[]
  let changes: number

  beforeEach(async () => {
    db = await memoryDatabase()
    await mirrorDefinitions(db)
    warnings = []
    writes = new Writes((line) => warnings.push(line))
    changes = 0
  })

  const seed = (raw: Record<string, unknown>) => importConfig(db, raw)
  const open = () => ConfigStore.open({ db, writes, intervalMs: 1000, onChange: () => changes++, warn: (message) => warnings.push(message) })
  /** The stored settings once every write is done, in the config file's shape. */
  const read = async () => {
    await writes.settled()
    return fileOf(await readSettings(db))
  }
  /**
   * A seed has no version, so it imports as an old config that keeps every provider on the checked CLI (BTN-603), the
   * manual labels out of the chain (BTN-758) and the default models as launch profiles (BTN-2104).
   */
  const stored = (raw: Record<string, unknown>) =>
    fresh({ profiles: [expect.objectContaining({ name: 'Claude | opus', provider: 'claude', model: 'opus' })], profile: expect.any(String), cli: { claude: 'checked', codex: 'checked', opencode: 'checked', copilot: 'checked' }, chain: { excludedLabels: ['Manual', 'Вручную'] }, ...raw })
  /** The stored settings of a database nothing was imported into. */
  const fresh = (raw: Record<string, unknown>) => ({ version: SCHEMA_VERSION, ...raw })

  it('keeps the test-project flag across a repeated save and reopening the store', async () => {
    await seed({ projects: [abc()] })
    const store = await open()
    const base = store.view().projects['id-abc']!
    const next = { ...base, testProject: true }
    store.saveProject('id-abc', next, base)
    await writes.settled()
    expect(store.current.settings['id-abc']!.testProject).toBe(true)
    store.saveProject('id-abc', next, next)
    await writes.settled()
    expect((await open()).view().projects['id-abc']!.testProject).toBe(true)
  })

  it("writes the project's width alone, as the fit to its machines cuts it (BTN-1571)", async () => {
    await seed({ projects: [abc({ prompt: 'Hi.' })] })
    const store = await open()
    store.saveWidth('id-abc', 2)
    expect((await read()).projects).toEqual([{ id: 'id-abc', key: 'ABC', tracker: 'huly', repo: 'C:\\abc', prompt: 'Hi.', width: 2 }])
    store.saveWidth('id-abc', 1)
    expect(store.current.settings['id-abc']).toMatchObject({ width: 1, prompt: 'Hi.' })
    expect((await read()).projects).toEqual([{ id: 'id-abc', key: 'ABC', tracker: 'huly', repo: 'C:\\abc', prompt: 'Hi.' }])
    expect(() => store.saveWidth('id-none', 1)).toThrow()
  })

  it('applies settings written past it at the next look, and keeps the last working ones while the stored ones do not parse', async () => {
    await seed({ projects: [abc()] })
    const config = await open()

    await putSettings(db, [{ key: 'parallel', project: null, qualifier: '', value: 0 }], 'hand')
    await config.look()
    expect(config.error?.code).toBe('config.parallel')
    expect(config.current.parallel).toBe(1)
    expect(warnings).toHaveLength(1)

    await seed({ chain: { requiredLabels: ['Auto'] }, projects: [abc(), xyz()] })
    await config.look()
    expect(config.error).toBeNull()
    expect(config.current.rules['id-abc']?.requiredLabels).toEqual(['Auto'])
    expect(config.current.projects).toEqual({ 'id-abc': 'C:\\abc', 'id-xyz': 'C:\\xyz' })
    expect(changes).toBe(2)

    await config.look()
    expect(changes).toBe(2)
  })

  it('does not take its own write back for a look that began before it', async () => {
    await seed({ projects: [abc()] })
    const config = await open()

    const look = config.look()
    config.saveShared({ ...config.view().shared, parallel: 3 }, config.view().shared)
    await look
    await config.look()
    expect(config.current.parallel).toBe(3)
    expect(changes).toBe(1)
  })

  it('writes the settings of a project into its rows and applies them at once', async () => {
    await seed({ projects: [abc(), xyz({ slot: 2 })] })
    const config = await open()
    const form = (project: string) => config.view().projects[project]!

    const settings = { ...form('id-abc'), branch: 'master', prompt: ' Mind Library. ', beforeStart: ['npm ci', ' '], check: ['npm test'], remoteProfiles: { github: 'org' }, carryAgent: true }
    config.saveProject('id-abc', { ...settings, own: { 'ci.kinds': ['github'], 'ci.waitMinutes': 20, fillMilestone: true } }, form('id-abc'))
    config.saveProject('id-xyz', { ...form('id-xyz'), prompt: 'Run tests.' }, form('id-xyz'))
    expect(await read()).toEqual(
      stored({
        projects: [
          abc({ branch: 'master', prompt: 'Mind Library.', commands: { beforeStart: ['npm ci'], check: ['npm test'] }, ci: { kinds: ['github'], waitMinutes: 20 }, remoteProfiles: { github: 'org' }, carryAgent: true, fillMilestone: true }),
          xyz({ slot: 2, prompt: 'Run tests.' }),
        ],
      }),
    )
    const defaults = projectDefaults()
    expect(config.current.settings['id-abc']).toEqual(projectDefaults({
      branch: 'master',
      prompt: 'Mind Library.',
      beforeStart: ['npm ci'],
      check: ['npm test'],
      ci: { ...defaults.ci, kinds: ['github'], waitMinutes: 20 },
      remoteProfiles: { github: 'org' },
      carryAgent: true,
      fillMilestone: true,
      own: { 'ci.kinds': ['github'], 'ci.waitMinutes': 20, fillMilestone: true },
    }))
  })

  it('removes the rows of cleared settings', async () => {
    await seed({ projects: [abc({ brief: false, prompt: 'Old.', commands: { beforeStart: ['npm ci'], check: ['npm test'] }, ci: { waitMinutes: 5 } })] })
    const config = await open()

    const form = config.view().projects['id-abc']!
    config.saveProject('id-abc', { ...form, prompt: '', beforeStart: [], check: [], own: {} }, form)
    expect(await read()).toEqual(stored({ projects: [abc({ brief: false })] }))
  })

  it('refuses a project it does not know, and settings that would not parse, writing nothing', async () => {
    await seed({ projects: [abc()] })
    const config = await open()
    const form = config.view().projects['id-abc']!

    expect(() => config.saveProject('XYZ', { ...form, prompt: 'Hi.' }, form)).toThrow(/XYZ/)
    expect(() => config.saveProject('id-abc', { ...form, tracker: 'github' }, form)).toThrow(expect.objectContaining({ notice: expect.objectContaining({ code: 'config.trackerProject' }) }))
    expect(await read()).toEqual(stored({ projects: [abc()] }))
    expect(changes).toBe(0)
  })

  it('starts empty from an empty database', async () => {
    const config = await open()
    expect(config.current.projects).toEqual({})
    expect(await read()).toEqual(fresh({ projects: [] }))
  })

  it('adds a project the wizard checked, with an id of its own, and applies it at once', async () => {
    await seed({ projects: [abc()] })
    const config = await open()

    const id = config.addProject({ repo: 'D:\\new', branch: 'main', key: 'NEW', name: '', tracker: 'huly', trackerProject: '', profile: null, slot: 1, milestones: [] })
    expect(await read()).toEqual(stored({ projects: [abc(), { id, key: 'NEW', repo: 'D:\\new', tracker: 'huly', slot: 1, color: 2 }] }))
    expect(config.current.keys[id]).toBe('NEW')
    expect(config.current.slots[id]).toBe(1)
  })

  it('refuses a project the config would not parse and writes nothing', async () => {
    await seed({ projects: [abc()] })
    const config = await open()

    // The key may repeat (BTN-271), but two chains on one Huly project need their milestones split.
    expect(() => config.addProject({ repo: 'D:\\new', branch: 'main', key: 'ABC', name: '', tracker: 'huly', trackerProject: '', profile: null, slot: 0, milestones: [] })).toThrow(
      expect.objectContaining({ notice: expect.objectContaining({ code: 'config.trackerProjectShared' }) }),
    )
    expect(await read()).toEqual(stored({ projects: [abc()] }))
  })

  it('removes a project with its rows and applies it at once', async () => {
    await seed({ projects: [abc({ prompt: 'Old.' }), xyz()] })
    const config = await open()

    config.removeProject('id-abc')
    expect(await read()).toEqual(stored({ projects: [xyz()] }))
    expect((await db.query(`select * from setting_values where project_id = 'id-abc'`)).rows).toEqual([])
    expect(config.current.projects).toEqual({ 'id-xyz': 'C:\\xyz' })
    expect(() => config.removeProject('id-abc')).toThrow(expect.objectContaining({ notice: expect.objectContaining({ code: 'config.unknownProject' }) }))
  })

  it('writes the shared settings and applies them at once, with no tracker of its own (BTN-345)', async () => {
    await seed({ projects: [abc()] })
    const config = await open()

    config.saveShared({ ...config.view().shared, parallel: 2 }, config.view().shared)
    expect(await read()).toEqual(stored({ parallel: 2, projects: [abc()] }))
    expect(config.current.parallel).toBe(2)
    expect(config.view().shared).not.toHaveProperty('tracker')
  })

  it('gives the same settings in the same key order whether read from the database or just written (BTN-781)', async () => {
    await seed({ trimTools: true, parallel: 2, projects: [abc({ slot: 2, prompt: 'Run tests.', carryAgent: true, fillMilestone: true }), xyz({ branch: 'dev' })] })
    const config = await open()
    const fromDb = config.raw()

    config.saveShared(config.view().shared, config.view().shared)
    expect(JSON.stringify(config.raw())).toBe(JSON.stringify(fromDb))
    expect(settingsDrafts(fromDb, config.raw())).toEqual([])

    config.saveSwitches({ unattended: true })
    expect(settingsDrafts(fromDb, config.raw()).map((draft) => draft.notice.code)).toEqual(['eventLog.settings'])
    await writes.settled()
    expect(JSON.stringify((await open()).raw())).toBe(JSON.stringify(config.raw()))
  })

  it('keeps the Agent SDK of Claude on the checked CLI: refuses Installed, and a failed copy does not fall back (BTN-610)', async () => {
    await seed({ execution: { claude: 'sdk' }, projects: [] })
    const config = await open()

    expect(() => config.saveCli('claude', 'system')).toThrow(/execution.claude: sdk/)
    config.fallBackCli('claude')
    expect(config.current.cli.claude).toBe('checked')
    config.fallBackCli('codex')
    expect(config.current.cli.codex).toBe('system')
    config.saveExecution('claude', 'bg')
    config.fallBackCli('claude')
    expect(config.current.cli.claude).toBe('system')
    expect(() => config.saveExecution('claude', 'sdk')).toThrow(/execution.claude: sdk/)
  })

  it('lets the shared form move Claude off the Agent SDK while the checked CLI stays (BTN-638)', async () => {
    await seed({ execution: { claude: 'sdk' }, projects: [] })
    const config = await open()

    const base = config.view().shared
    config.saveShared({ ...base, execution: { ...base.execution, claude: 'bg' } }, base)
    expect(config.current.execution.claude).toBe('bg')
    expect(config.current.cli.claude).toBe('checked')
  })

  it('takes Execution and the CLI version of one form save as a pair, both ways (BTN-682)', async () => {
    await seed({ execution: { claude: 'sdk' }, projects: [] })
    const config = await open()

    const base = config.view().shared
    config.saveShared({ ...base, execution: { ...base.execution, claude: 'bg' }, cli: { ...base.cli, claude: 'system' } }, base)
    expect([config.current.execution.claude, config.current.cli.claude]).toEqual(['bg', 'system'])

    const back = config.view().shared
    expect(() => config.saveShared({ ...back, execution: { ...back.execution, claude: 'sdk' } }, back)).toThrow(/execution.claude: sdk/)
    config.saveShared({ ...back, execution: { ...back.execution, claude: 'sdk' }, cli: { ...back.cli, claude: 'checked' } }, back)
    expect([config.current.execution.claude, config.current.cli.claude]).toEqual(['sdk', 'checked'])
  })

  it('writes the chain switches only when they change', async () => {
    const config = await open()
    expect([config.current.unattended, config.current.trimTools]).toEqual([false, true])

    config.saveSwitches({ unattended: true, trimTools: true })
    expect(await read()).toEqual(fresh({ unattended: true, projects: [] }))
    expect(changes).toBe(1)
    config.saveSwitches({ unattended: true })
    expect(changes).toBe(1)
    config.saveSwitches({ trimTools: false, unattended: false })
    expect(await read()).toEqual(fresh({ trimTools: false, projects: [] }))
  })

  it('tells the page a profile the moved role took away, and nothing while the profile stays (BTN-2550)', async () => {
    const profile = (id: string, provider: string, model: string) => ({ id, name: id, provider, model, effort: null, window: null, prompt: null })
    await seed({ version: SCHEMA_VERSION, profiles: [profile('opus', 'claude', 'opus'), profile('sol', 'codex', 'gpt-6.1-sol')], profile: 'opus', projects: [] })
    let refused = false
    const config = await ConfigStore.open({ db, writes, intervalMs: 1000, onChange: () => changes++, warn: (message) => warnings.push(message), refusals: () => ({ rulesOut: () => refused }) })

    config.saveActive('codex', 'codex')
    expect(config.view().profileSwap).toBeUndefined()
    config.saveActive('claude', 'work')
    refused = true
    config.saveActive('codex', 'codex')
    expect(config.view().profileSwap).toMatchObject({ from: 'opus', to: 'sol' })
    await writes.settled()
  })

  it('keeps the switches of test projects in the projects list and on /stats, hidden by default', async () => {
    const config = await open()
    expect([config.current.homeShowTests, config.current.statsShowTests]).toEqual([false, false])

    config.saveSwitches({ statsShowTests: true })
    expect([config.current.homeShowTests, config.current.statsShowTests]).toEqual([false, true])
    expect(await read()).toEqual(fresh({ statsShowTests: true, projects: [] }))
    config.saveSwitches({ homeShowTests: true, statsShowTests: false })
    expect(await read()).toEqual(fresh({ homeShowTests: true, projects: [] }))
  })
})
