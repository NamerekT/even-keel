import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { parseConfig } from '../config.js'
import { noticeOf } from '../notice/notice.js'
import { memoryDatabase } from '../storage/memory.js'
import { currentConfig } from '../storage/migrations.js'
import { SCHEMA_VERSION } from '../storage/schema.js'
import { stateValue } from '../storage/service-state.js'
import { IMPORTED_SUFFIX } from '../storage/state-files.js'
import { fileOf } from './file.js'
import { FULL } from './full.fixture.js'
import { configOfFile, exportConfig, importConfig, prepareSettings } from './import.js'
import { mirrorDefinitions, putSettings, readSettings, settingsText } from './store.js'

const abc = { id: 'id-abc', key: 'ABC', repo: 'C:\\abc' }
/** The rows v21 writes for a file of before (BTN-603): every provider stays on the checked copy. */
const CHECKED_ROWS = ['claude', 'codex', 'opencode', 'copilot'].map((qualifier) => ({ key: 'cli', project: null, qualifier, value: 'checked' }))
/** The default model of a file older than v42 as a launch profile (BTN-2104). */
const OPUS = { id: expect.any(String), name: 'Claude | opus', provider: 'claude', model: 'opus', effort: null, window: null, prompt: null }
const PROFILE_ROWS = [
  { key: 'profiles', project: null, qualifier: '', value: [OPUS] },
  { key: 'profile', project: null, qualifier: '', value: expect.any(String) },
]
/** What a file older than v28 gets written for the labels that were built in (BTN-758). */
const MANUAL_ROW = { key: 'chain.excludedLabels', project: null, qualifier: '', value: ['Manual', 'Вручную'] }

describe('the settings in the database', { timeout: 30_000 }, () => {
  let db: PGlite
  let dir: string
  let file: string
  let logs: string[]

  beforeEach(async () => {
    db = await memoryDatabase()
    dir = mkdtempSync(join(tmpdir(), 'even-keel-settings-'))
    file = join(dir, 'even-keel.config.json')
    logs = []
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const write = (value: unknown) => writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value))
  const prepare = () => prepareSettings({ db, file, log: (line) => logs.push(line) })
  const config = async () => parseConfig(fileOf(await readSettings(db)))

  it('imports the config file once at the first start and keeps it renamed', async () => {
    write({ parallel: 2, updates: { notify: false, dismissed: '0.2.0' }, projects: [abc] })
    await prepare()
    expect((await config()).parallel).toBe(2)
    expect((await config()).updates).toEqual({ check: true, notify: false })
    expect((await config()).projects).toEqual({ 'id-abc': 'C:\\abc' })
    expect(await stateValue(db, 'updates.dismissed')).toBe('0.2.0')
    expect(existsSync(file)).toBe(false)
    expect(JSON.parse(readFileSync(`${file}${IMPORTED_SUFFIX}`, 'utf8')).parallel).toBe(2)
    expect(logs).toEqual([`config: moved ${file} into the database: 1 projects, 10 settings; the file is kept as ${file}${IMPORTED_SUFFIX}`])

    write({ parallel: 5, projects: [] })
    await prepare()
    expect((await config()).parallel).toBe(2)
    expect(existsSync(file)).toBe(true)
    expect(logs[1]).toMatch(/is not read, the settings are in the database/)
  })

  it('starts empty without a file, and does not read one that comes later', async () => {
    await prepare()
    expect((await config()).projects).toEqual({})
    write({ projects: [abc] })
    await prepare()
    expect((await config()).projects).toEqual({})
  })

  it('keeps the chain switches the database had unless the file sets them', async () => {
    await mirrorDefinitions(db)
    await putSettings(db, [{ key: 'unattended', project: null, qualifier: '', value: true }], 'import')
    await putSettings(db, [{ key: 'trimTools', project: null, qualifier: '', value: false }], 'import')
    write({ trimTools: true, projects: [abc] })
    await prepare()
    expect(await config()).toMatchObject({ unattended: true, trimTools: true })
  })

  it('stops at a file that does not parse, writes nothing and leaves the file', async () => {
    write({ projects: [{ key: 'ABC' }] })
    const code = await prepare().then(
      () => undefined,
      (error: unknown) => noticeOf(error).code,
    )
    expect(code).toBe('config.repoEmpty')
    expect(existsSync(file)).toBe(true)
    expect(await stateValue(db, 'config.imported')).toBeUndefined()
    expect((await readSettings(db)).records).toEqual([])
  })

  it('gives config-export a file config-import reads back into the same rows', async () => {
    await prepare()
    await importConfig(db, FULL)
    const before = await readSettings(db)
    const exported = await exportConfig(db)

    const other = await memoryDatabase()
    await prepareSettings({ db: other, file, log: () => {} })
    await importConfig(other, JSON.parse(exported))
    expect(settingsText(await readSettings(other))).toBe(settingsText(before))
    expect(parseConfig(JSON.parse(exported))).toEqual(parseConfig(currentConfig(FULL)))
  })

  it('puts the file whole in place of the stored settings', async () => {
    await prepare()
    await importConfig(db, { parallel: 3, unattended: true, projects: [abc, { id: 'id-xyz', key: 'XYZ', repo: 'C:\\xyz', prompt: 'Hi.' }] })
    await importConfig(db, { projects: [abc] })
    expect(await config()).toMatchObject({ parallel: 1, unattended: false, projects: { 'id-abc': 'C:\\abc' } })
    expect((await db.query("select key, project_id, value from setting_values where key <> 'cli' order by key")).rows).toEqual([
      { key: 'chain.excludedLabels', project_id: null, value: '["Manual","Вручную"]' },
      { key: 'profile', project_id: null, value: expect.any(String) },
      { key: 'profiles', project_id: null, value: expect.stringContaining('Claude | opus') },
      { key: 'tracker', project_id: 'id-abc', value: '"huly"' },
    ])
  })

  it("cuts a width above the project's machines, two of them one turned off, and says so (BTN-1571)", async () => {
    await prepare()
    await importConfig(db, { projects: [abc] })
    const OWN = '11111111-1111-4111-8111-111111111111'
    const LAPTOP = '22222222-2222-4222-8222-222222222222'
    const GONE = '33333333-3333-4333-8333-333333333333'
    await db.query(`insert into service_state (name, value) values ('machines.own', $1)`, [JSON.stringify(OWN)])
    await db.query(
      `insert into machines (id, name, secret_hash, created_at, joined_at, revoked_at) values
       ($1, 'Example server', 'h1', 1, null, null), ($2, 'Example laptop', 'h2', 1, 2, null), ($3, 'Example desktop', 'h3', 1, 2, 3)`,
      [OWN, LAPTOP, GONE],
    )
    await db.query(`insert into project_machines (project_id, machine_id, enabled) values ('id-abc', $1, true), ('id-abc', $2, false), ('id-abc', $3, true)`, [OWN, LAPTOP, GONE])
    const width = async () => (await config()).settings['id-abc']!.width

    expect((await importConfig(db, { projects: [{ ...abc, width: 2 }] })).cut).toEqual([])
    expect(await width()).toBe(2)
    const { cut } = await importConfig(db, { projects: [{ ...abc, width: 3 }, { id: 'id-xyz', key: 'XYZ', repo: 'C:\\xyz', width: 2 }] })
    expect(await width()).toBe(2)
    // A project with no machine elsewhere has the own one alone.
    expect((await config()).settings['id-xyz']!.width).toBe(1)
    expect(cut).toEqual([
      'config: project ABC (id-abc) has 2 machine(s), so its width 3 is stored as 2',
      'config: project XYZ (id-xyz) has 1 machine(s), so its width 2 is stored as 1',
    ])
  })

  it('brings a file of an older schema to the current one and gives its projects ids', () => {
    const { contents } = configOfFile({ model: 'opus', projects: { ABC: 'C:\\abc' } })
    expect(contents.records).toEqual([{ id: expect.stringMatching(/^[0-9a-f-]{36}$/), key: 'ABC', name: null, repo: 'C:\\abc', branch: 'main', trackerProjects: {} }])
    expect(contents.rows).toEqual([
      MANUAL_ROW,
      ...PROFILE_ROWS,
      ...CHECKED_ROWS,
      { key: 'tracker', project: contents.records[0]!.id, qualifier: '', value: 'huly' },
    ])
  })

  it('stores the tracker of each project, the shared one of an older file and GitHub for one of the current schema (BTN-345)', () => {
    const older = configOfFile({ version: 12, tracker: 'linear', projects: [abc] }).contents.rows
    expect(older).toEqual([MANUAL_ROW, ...PROFILE_ROWS, ...CHECKED_ROWS, { key: 'tracker', project: 'id-abc', qualifier: '', value: 'linear' }])
    const current = configOfFile({ version: SCHEMA_VERSION, tracker: 'huly', projects: [{ ...abc, github: 'octo-org/abc' }] }).contents.rows
    expect(current).toEqual([{ key: 'tracker', project: 'id-abc', qualifier: '', value: 'github' }])
  })
})
