import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanFixture, fixture } from './service.fixture.js'
import { loadPackages, savePackages } from './store.js'

afterEach(() => cleanFixture())

const install = (id: string) => ({
  id, version: '1.0.0', at: '2026-11-02T07:00:00.000Z', extras: true,
  servers: { tools: { entry: { command: 'node' }, npm: null } },
})

/** The hub's catalog with an old and a current install of one package, neither pinned by the hub's own tasks. */
function hub() {
  const { file, cache, reload, lines } = fixture()
  savePackages(file, {
    packages: { 'tools@example': { kind: 'plugin', plugin: { name: 'tools', marketplace: 'example' }, default: true, settings: {}, installs: [install('old'), install('new')] } },
    projects: {},
    pins: { project: { 'ABC-9': { 'tools@example': 'new' } } },
  })
  for (const id of ['old', 'new']) mkdirSync(join(cache, 'tools@example', id, 'plugin'), { recursive: true })
  return { packages: reload(), file, cache, lines }
}

const ids = (file: string) => loadPackages(file)!.packages['tools@example']!.installs.map((each) => each.id)

describe("a machine elsewhere's pins hold the hub's installs (BTN-1992)", () => {
  it('keeps the install a task of the machine is pinned to, through an update on the hub', async () => {
    const { packages, file, plugin } = { ...fixture() }
    await packages.install('tools@example')
    const pinned = ids(file)[0]!
    packages.holdElsewhere({ project: { 'ABC-1': { 'tools@example': pinned } } }, [{ project: 'project', task: 'ABC-1' }])
    plugin('2.0.0', 'issues')
    await packages.update('tools@example')
    expect(ids(file)).toHaveLength(2)
    expect(ids(file)[0]).toBe(pinned)
    expect(loadPackages(file)!.pins.project).toEqual({ 'ABC-1': { 'tools@example': pinned } })
  })

  it('lets the install go once the machine pins the task no more', () => {
    const { packages, file, cache, lines } = hub()
    const theirs = [{ project: 'project', task: 'ABC-1' }]
    packages.holdElsewhere({ project: { 'ABC-1': { 'tools@example': 'old' } } }, theirs)
    expect(ids(file)).toEqual(['old', 'new'])
    packages.holdElsewhere({ project: {} }, theirs)
    expect(ids(file)).toEqual(['new'])
    // The log says the hub lets the installs go, not that it keeps none (BTN-1997).
    expect(lines.at(-1)).toContain('ABC-1 on a machine elsewhere pins nothing any more: the hub lets its installs go')
    expect(existsSync(join(cache, 'tools@example', 'old'))).toBe(false)
    expect(loadPackages(file)!.pins.project).toEqual({ 'ABC-9': { 'tools@example': 'new' } })
  })

  it('lets the install go when the task is released', () => {
    const { packages, file } = hub()
    packages.holdElsewhere({ project: { 'ABC-1': { 'tools@example': 'old' } } }, [{ project: 'project', task: 'ABC-1' }])
    packages.release('project', 'ABC-1')
    expect(ids(file)).toEqual(['new'])
  })

  it("leaves the tasks of a project the machine tells no pins of, and the tasks not the machine's, as they are", () => {
    const { packages, file } = hub()
    packages.holdElsewhere({ project: { 'ABC-1': { 'tools@example': 'old' } } }, [{ project: 'project', task: 'ABC-1' }])
    packages.holdElsewhere({}, [{ project: 'project', task: 'ABC-1' }])
    packages.holdElsewhere({ project: {} }, [])
    expect(loadPackages(file)!.pins.project).toEqual({ 'ABC-9': { 'tools@example': 'new' }, 'ABC-1': { 'tools@example': 'old' } })
    expect(ids(file)).toEqual(['old', 'new'])
  })

  it('takes no pin on an install the hub no longer has', () => {
    const { packages, file } = hub()
    packages.holdElsewhere({ project: { 'ABC-1': { 'tools@example': 'gone' } } }, [{ project: 'project', task: 'ABC-1' }])
    expect(loadPackages(file)!.pins.project).toEqual({ 'ABC-9': { 'tools@example': 'new' } })
  })
})
