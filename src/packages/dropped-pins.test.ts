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

/** An old and a current install of one package: ABC-1 and ABC-2 pinned to the old one, ABC-9 to the current one. */
function pinned() {
  const { file, cache, reload, lines } = fixture()
  savePackages(file, {
    packages: { 'tools@example': { kind: 'plugin', plugin: { name: 'tools', marketplace: 'example' }, default: true, settings: {}, installs: [install('old'), install('new')] } },
    projects: {},
    pins: { project: { 'ABC-1': { 'tools@example': 'old' }, 'ABC-2': { 'tools@example': 'old' }, 'ABC-9': { 'tools@example': 'new' } } },
  })
  for (const id of ['old', 'new']) mkdirSync(join(cache, 'tools@example', id, 'plugin'), { recursive: true })
  return { packages: reload(), file, cache, lines }
}

const ids = (file: string) => loadPackages(file)!.packages['tools@example']!.installs.map((each) => each.id)

describe('the pins of a task out of the chain (BTN-1994)', () => {
  it('go, and the old install goes once no task holds it', () => {
    const { packages, file, cache } = pinned()
    packages.releaseDropped((_project, task) => task === 'ABC-1')
    expect(loadPackages(file)!.pins.project).toEqual({ 'ABC-2': { 'tools@example': 'old' }, 'ABC-9': { 'tools@example': 'new' } })
    expect(ids(file)).toEqual(['old', 'new'])
    packages.releaseDropped((_project, task) => task === 'ABC-2')
    expect(loadPackages(file)!.pins.project).toEqual({ 'ABC-9': { 'tools@example': 'new' } })
    expect(ids(file)).toEqual(['new'])
    expect(existsSync(join(cache, 'tools@example', 'old'))).toBe(false)
  })

  it('leave the pins of the tasks kept as they are', () => {
    const { packages, file } = pinned()
    packages.releaseDropped(() => false)
    expect(Object.keys(loadPackages(file)!.pins.project!)).toEqual(['ABC-1', 'ABC-2', 'ABC-9'])
    expect(ids(file)).toEqual(['old', 'new'])
  })

  it('let the install go at the next update when it was the current one', async () => {
    const { packages, file, plugin } = fixture()
    await packages.install('tools@example')
    const [held] = ids(file)
    packages.holdElsewhere({ project: { 'ABC-1': { 'tools@example': held! } } }, [{ project: 'project', task: 'ABC-1' }])
    packages.releaseDropped((project, task) => project === 'project' && task === 'ABC-1')
    expect(loadPackages(file)!.pins.project).toBeUndefined()
    expect(ids(file)).toEqual([held])
    plugin('2.0.0', 'issues')
    await packages.update('tools@example')
    expect(ids(file)).toHaveLength(1)
    expect(ids(file)[0]).not.toBe(held)
  })
})
