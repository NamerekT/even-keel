import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Packages } from './service.js'
import { cleanFixture, fixture, fixtureDir } from './service.fixture.js'
import { loadPackages, savePackages } from './store.js'
import { emptyPackages } from './model.js'

const TOOLS = 'tools@example'
const NOTES = 'notes@example'

afterEach(cleanFixture)

const settled = () => new Promise((done) => setTimeout(done, 20))

/** A fresh catalog beside a marketplace of `tools` (an MCP server) and `notes` (a skill). */
function fresh() {
  const made = fixture()
  const put = (path: string, text: string) => {
    const file = join(fixtureDir(), 'own', path)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, text)
  }
  const market = (...extra: string[]) =>
    put('.claude-plugin/marketplace.json', JSON.stringify({ name: 'example', plugins: [{ name: 'tools', source: './plugin' }, ...['notes', ...extra].map((name) => ({ name, source: `./${name}` }))] }))
  const manifest = (name: string, version = '1.0.0') => put(`${name}/.claude-plugin/plugin.json`, JSON.stringify({ name, version }))
  market()
  manifest('notes')
  put('notes/skills/notes/SKILL.md', 'notes')
  savePackages(made.file, emptyPackages())
  const packages = made.reload()
  const row = (name: string, from: Packages = packages) => from.view().packages.find((each) => each.name === name)
  const cell = (name: string) => packages.view().projects.project!.cells[name]
  const stored = () => loadPackages(made.file)!
  return { ...made, packages, row, cell, stored, market, manifest }
}

describe("Even Keel's own plugins are in the catalog before they are turned on (BTN-2223)", () => {
  it('lists each one off and not installed, with what it brings, and writes and installs nothing', async () => {
    const { packages, row, cell, stored, cache } = fresh()
    await packages.start()
    await settled()
    expect(packages.view().packages.map((each) => each.name)).toEqual([TOOLS, NOTES])
    expect(row(TOOLS)).toMatchObject({ offered: true, installed: false, installing: false, default: false, error: null, servers: ['tools'], extras: false })
    expect(row(NOTES)).toMatchObject({ offered: true, servers: [], extras: true })
    expect(cell(TOOLS)).toEqual({ choice: null, enabled: false, own: {}, problems: [] })
    expect(stored().packages).toEqual({})
    expect(existsSync(cache)).toBe(false)
    await packages.close()
  })

  it('does not hold the chain', () => {
    const { packages } = fresh()
    expect(packages.blocked('project')).toBe(false)
    expect(packages.unready('project')).toEqual([])
    expect(packages.view().projects.project!.problems).toEqual([])
  })

  it('shows a plugin a new version of Even Keel adds to the marketplace', () => {
    const { reload, row, market, manifest } = fresh()
    market('browser')
    manifest('browser')
    expect(row('browser@example', reload())).toMatchObject({ offered: true })
  })

  it('leaves the plugins of other marketplaces out until they are added', () => {
    const { deps, row, packages } = fresh()
    const theirs = join(fixtureDir(), 'theirs')
    mkdirSync(join(theirs, '.claude-plugin'), { recursive: true })
    writeFileSync(join(theirs, '.claude-plugin/marketplace.json'), JSON.stringify({ name: 'theirs', plugins: [{ name: 'other', source: './other' }] }))
    mkdirSync(join(deps.globalDir, 'plugins'), { recursive: true })
    writeFileSync(join(deps.globalDir, 'plugins/known_marketplaces.json'), JSON.stringify({ theirs: { installLocation: theirs, source: { source: 'directory' } } }))
    expect(row('other@theirs')).toBeUndefined()
    expect(packages.view().available).toContainEqual({ plugin: 'other', marketplace: 'theirs' })
  })

  it('installs one turned on by default, on in every project', async () => {
    const { packages, row, cell } = fresh()
    packages.setDefault(NOTES, true)
    await vi.waitFor(() => expect(row(NOTES)).toMatchObject({ installed: true, version: '1.0.0', default: true }))
    expect(row(NOTES)!.offered).toBeUndefined()
    expect(cell(NOTES)).toMatchObject({ enabled: true, choice: null })
  })

  it('installs one turned on in a project, off by default', async () => {
    const { packages, row, cell } = fresh()
    packages.choose('project', NOTES, 'on')
    await vi.waitFor(() => expect(row(NOTES)).toMatchObject({ installed: true, default: false }))
    expect(cell(NOTES)).toMatchObject({ enabled: true, choice: 'on' })
  })

  it('takes a switch off of a package that is off already without a record', () => {
    const { packages, stored } = fresh()
    packages.setDefault(NOTES, false)
    packages.choose('project', NOTES, 'off')
    packages.choose('project', NOTES, null)
    expect(stored().packages).toEqual({})
  })

  it('returns the row to off and not installed once removed, its files gone, and does not turn it on again', async () => {
    const { packages, row, stored, cache, reload } = fresh()
    packages.setDefault(NOTES, true)
    await vi.waitFor(() => expect(row(NOTES)!.installed).toBe(true))
    const folder = join(cache, NOTES, stored().packages[NOTES]!.installs[0]!.id)
    expect(existsSync(folder)).toBe(true)
    packages.remove(NOTES)
    expect(row(NOTES)).toMatchObject({ offered: true, installed: false, default: false })
    expect(existsSync(folder)).toBe(false)
    const again = reload()
    await again.start()
    await settled()
    expect(row(NOTES, again)).toMatchObject({ offered: true })
    await again.close()
  })

  it('offers a removed one a running task still holds, and takes its install back when turned on', async () => {
    const { packages, row, stored } = fresh()
    packages.setDefault(NOTES, true)
    await vi.waitFor(() => expect(row(NOTES)!.installed).toBe(true))
    packages.startOf('project', 'ABC-1', 'claude')
    packages.remove(NOTES)
    expect(stored().packages[NOTES]).toMatchObject({ removed: true })
    expect(packages.view().packages.filter((each) => each.name === NOTES)).toEqual([expect.objectContaining({ offered: true, removed: false })])
    packages.setDefault(NOTES, true)
    await vi.waitFor(() => expect(row(NOTES)).toMatchObject({ installed: true, default: true }))
  })

  it('shows a failed install in its row while it is on, and nothing once it is turned off', async () => {
    const { packages, row, stored, manifest, file } = fresh()
    // A folder of the plugin that is not there: the copy fails.
    rmSync(join(fixtureDir(), 'own/notes'), { recursive: true, force: true })
    packages.choose('project', NOTES, 'on')
    await vi.waitFor(() => expect(row(NOTES)!.error).not.toBeNull())
    expect(row(NOTES)!.offered).toBeUndefined()
    expect(packages.blocked('project')).toBe(true)
    packages.choose('project', NOTES, 'off')
    expect(row(NOTES)).toMatchObject({ offered: true, error: null })
    expect(packages.blocked('project')).toBe(false)
    expect(stored().packages).toEqual({})
    manifest('notes')
    packages.choose('project', NOTES, 'on')
    await vi.waitFor(() => expect(row(NOTES)).toMatchObject({ installed: true, error: null }))
    expect(readFileSync(file, 'utf8')).toContain(NOTES)
  })

  it('does not install on start one the catalog kept without an install and on nowhere', async () => {
    const { file, reload, row, cache } = fresh()
    const plugin = (name: string) => ({ kind: 'plugin' as const, plugin: { name, marketplace: 'example' }, default: false, settings: {}, installs: [] })
    savePackages(file, { packages: { [NOTES]: plugin('notes') }, projects: {}, pins: {} })
    const started = reload()
    await started.start()
    await settled()
    expect(row(NOTES, started)).toMatchObject({ offered: true })
    expect(existsSync(cache)).toBe(false)
    await started.close()
  })

  it('leaves the list to the hub on a machine elsewhere', () => {
    const { deps } = fresh()
    expect(new Packages({ ...deps, hub: false }).view().packages).toEqual([])
  })
})
