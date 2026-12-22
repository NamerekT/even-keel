import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { emptyPackages, type PackageInstall, type PackageRecord } from './model.js'
import {
  installMarketplace,
  otherPlugins,
  parseRoute,
  routeOf,
  sessionPackages,
  sessionReach,
} from './launch.js'

const install = (id: string, servers: string[], extras = true): PackageInstall => ({
  id,
  version: '1.0.0',
  at: '2026-10-17T10:00:00.000Z',
  servers: Object.fromEntries(servers.map((name) => [name, { entry: { command: 'node' }, npm: null }])),
  extras,
})

function catalog() {
  const file = emptyPackages()
  const huly: PackageRecord = { kind: 'plugin', plugin: { name: 'huly', marketplace: 'even-keel' }, default: false, settings: {}, installs: [install('a', ['huly']), install('b', ['huly'])] }
  file.packages['huly@even-keel'] = huly
  file.packages.strata = { kind: 'mcp', server: { command: 'strata' }, default: true, settings: {}, installs: [install('s1', ['strata'], false)] }
  file.packages['pending@even-keel'] = { kind: 'plugin', plugin: { name: 'pending', marketplace: 'even-keel' }, default: true, settings: {}, installs: [] }
  file.projects.ABC = { on: ['huly@even-keel'], off: [], settings: {} }
  return file
}

const places = { gateway: 'http://127.0.0.1:4748', cache: join('C:', 'state', 'packages'), projectId: '11111111-1111-4111-8111-111111111111' }

describe('routes', () => {
  it('name the project by its id, the package with its install and the server', () => {
    const route = routeOf(places.projectId, 'huly@even-keel', 'b', 'huly')
    expect(route).toBe('/mcp/11111111-1111-4111-8111-111111111111/huly%40even-keel@b/huly')
    expect(parseRoute(route)).toEqual({ project: places.projectId, name: 'huly@even-keel', install: 'b', server: 'huly' })
    expect(parseRoute('/mcp/x/strata@s1/strata')).toEqual({ project: 'x', name: 'strata', install: 's1', server: 'strata' })
  })

  it('refuses any other path', () => {
    expect(parseRoute('/mcp/x/strata/strata')).toBeNull()
    expect(parseRoute('/api/state')).toBeNull()
    expect(parseRoute('/mcp/x/strata@s1/strata/more')).toBeNull()
  })
})

describe('sessionPackages', () => {
  it('gives the current install of every package of the project, plugin servers under the plugin', () => {
    const got = sessionPackages(catalog(), 'ABC', 'ABC-1', places)
    expect(got.installs).toEqual({ 'huly@even-keel': 'b', strata: 's1' })
    expect(got.plugins).toEqual([
      {
        package: 'huly@even-keel',
        dir: join(places.cache, 'huly@even-keel', 'b', 'plugin'),
        name: 'huly',
        marketplace: 'ek-b',
        marketplaceFile: join(places.cache, 'huly@even-keel', 'b', '.claude-plugin', 'marketplace.json'),
        servers: ['huly'],
      },
    ])
    expect(got.mcp).toEqual([
      { name: 'huly', plugin: 'huly', url: `http://127.0.0.1:4748${routeOf(places.projectId, 'huly@even-keel', 'b', 'huly')}` },
      { name: 'strata', plugin: null, url: `http://127.0.0.1:4748${routeOf(places.projectId, 'strata', 's1', 'strata')}` },
    ])
  })

  it("gives Even Keel's tasks server the session's task in its address (BTN-768)", () => {
    const file = catalog()
    const tasks = { ...install('t1', []), servers: { tasks: { entry: { type: 'http', url: 'http://127.0.0.1:4748/tasks' }, npm: null } } }
    file.packages['tasks@even-keel'] = { kind: 'plugin', plugin: { name: 'tasks', marketplace: 'even-keel' }, default: false, settings: {}, installs: [tasks] }
    file.projects.ABC!.on.push('tasks@even-keel')
    const got = sessionPackages(file, 'ABC', 'ABC-1', places)
    expect(got.mcp.find((each) => each.name === 'tasks')?.url).toBe(`http://127.0.0.1:4748${routeOf(places.projectId, 'tasks@even-keel', 't1', 'tasks')}?task=ABC-1`)
    const asking = { ...places, asks: true }
    const url = (task: string | null) => sessionPackages(file, 'ABC', task, asking, false, {}, task === null ? 'c1' : null).mcp.find((each) => each.name === 'tasks')?.url
    expect(url('ABC-1')).toMatch(/\/tasks\?task=ABC-1&ask=1$/)
    expect(url(null)).toMatch(/\/tasks\?ask=1$/)
    expect(sessionPackages(file, 'ABC', 'ABC-1', asking).mcp.filter((each) => each.url.includes('ask=1'))).toHaveLength(1)
  })

  it("gives the logbook the task, or a chat's id, and no other server the chat: it knows the caller by them (BTN-1782, BTN-1890)", () => {
    const file = catalog()
    const logbook = { ...install('l1', []), servers: { logbook: { entry: { type: 'http', url: 'http://127.0.0.1:4748/logbook' }, npm: null } } }
    file.packages['logbook@even-keel'] = { kind: 'plugin', plugin: { name: 'logbook', marketplace: 'even-keel' }, default: false, settings: {}, installs: [logbook] }
    file.projects.ABC!.on.push('logbook@even-keel')
    const url = `http://127.0.0.1:4748${routeOf(places.projectId, 'logbook@even-keel', 'l1', 'logbook')}`
    expect(sessionPackages(file, 'ABC', 'ABC-1', places).mcp.find((each) => each.name === 'logbook')?.url).toBe(`${url}?task=ABC-1`)
    expect(sessionPackages(file, 'ABC', null, places).mcp.find((each) => each.name === 'logbook')?.url).toBe(url)
    const chat = sessionPackages(file, 'ABC', null, places, false, {}, 'c 1').mcp
    expect(chat.find((each) => each.name === 'logbook')?.url).toBe(`${url}?chat=c%201`)
    expect(chat.filter((each) => each.url.includes('chat='))).toHaveLength(1)
  })

  it("gives the browser the task, or a chat's id: a session sees only its own tabs (BTN-2207)", () => {
    const file = catalog()
    const browser = { ...install('b1', []), servers: { browser: { entry: { type: 'http', url: 'http://127.0.0.1:4748/browser' }, npm: null } } }
    file.packages['browser@even-keel'] = { kind: 'plugin', plugin: { name: 'browser', marketplace: 'even-keel' }, default: false, settings: {}, installs: [browser] }
    file.projects.ABC!.on.push('browser@even-keel')
    const url = `http://127.0.0.1:4748${routeOf(places.projectId, 'browser@even-keel', 'b1', 'browser')}`
    expect(sessionPackages(file, 'ABC', 'ABC-1', places).mcp.find((each) => each.name === 'browser')?.url).toBe(`${url}?task=ABC-1`)
    expect(sessionPackages(file, 'ABC', null, places, false, {}, 'c 1').mcp.find((each) => each.name === 'browser')?.url).toBe(`${url}?chat=c%201`)
  })

  it("carries a server's own call timeout from its entry, and none from an entry without a positive number (BTN-2154)", () => {
    const file = catalog()
    const servers = {
      secrets: { entry: { type: 'http', url: 'http://127.0.0.1:4748/secrets', timeout: 720_000 }, npm: null },
      odd: { entry: { type: 'http', url: 'http://127.0.0.1:4748/odd', timeout: '720000' }, npm: null },
    }
    file.packages['secrets@even-keel'] = { kind: 'plugin', plugin: { name: 'secrets', marketplace: 'even-keel' }, default: false, settings: {}, installs: [{ ...install('x1', []), servers }] }
    file.projects.ABC!.on.push('secrets@even-keel')
    const mcp = sessionPackages(file, 'ABC', 'ABC-1', places).mcp
    expect(mcp.find((each) => each.name === 'secrets')?.timeout).toBe(720_000)
    expect(mcp.find((each) => each.name === 'odd')).not.toHaveProperty('timeout')
    expect(mcp.find((each) => each.name === 'huly')).not.toHaveProperty('timeout')
  })

  it("leaves Even Keel's memory server out for an agent that reads the memory folder itself, its plugin in (BTN-1647)", () => {
    const file = catalog()
    const bridge = { ...install('m1', []), servers: { memory: { entry: { type: 'http', url: 'http://127.0.0.1:4748/memory' }, npm: null } } }
    file.packages['agent-bridge@even-keel'] = { kind: 'plugin', plugin: { name: 'agent-bridge', marketplace: 'even-keel' }, default: false, settings: {}, installs: [bridge] }
    file.projects.ABC!.on.push('agent-bridge@even-keel')
    const memory = `http://127.0.0.1:4748${routeOf(places.projectId, 'agent-bridge@even-keel', 'm1', 'memory')}?task=ABC-1`
    expect(sessionPackages(file, 'ABC', 'ABC-1', places).mcp.map((each) => each.url)).toContain(memory)
    const files = sessionPackages(file, 'ABC', 'ABC-1', places, true)
    expect(files.mcp.map((each) => each.name)).toEqual(['huly', 'strata'])
    expect(files.plugins.map((each) => each.package)).toContain('agent-bridge@even-keel')
    expect(files.installs).toHaveProperty('agent-bridge@even-keel', 'm1')
  })

  it("gives Even Keel's CI server to a fix of main and a project chat, never to a task's session (BTN-2043)", () => {
    const file = catalog()
    const servers = { memory: { entry: { type: 'http', url: 'http://127.0.0.1:4748/memory' }, npm: null }, ci: { entry: { type: 'http', url: 'http://127.0.0.1:4748/ci' }, npm: null } }
    file.packages['agent-bridge@even-keel'] = { kind: 'plugin', plugin: { name: 'agent-bridge', marketplace: 'even-keel' }, default: false, settings: {}, installs: [{ ...install('m1', []), servers }] }
    file.projects.ABC!.on.push('agent-bridge@even-keel')
    const ci = `http://127.0.0.1:4748${routeOf(places.projectId, 'agent-bridge@even-keel', 'm1', 'ci')}`
    expect(sessionPackages(file, 'ABC', 'ABC-1', places).mcp.map((each) => each.name)).not.toContain('ci')
    expect(sessionPackages(file, 'ABC', 'ABC-FIX', places).mcp.find((each) => each.name === 'ci')?.url).toBe(`${ci}?task=ABC-FIX`)
    expect(sessionPackages(file, 'ABC', 'ABC-FIX.3', places).mcp.find((each) => each.name === 'ci')?.url).toBe(`${ci}?task=ABC-FIX.3`)
    expect(sessionPackages(file, 'ABC', 'EKR-CARRY', places).mcp.map((each) => each.name)).not.toContain('ci')
    expect(sessionPackages(file, 'ABC', null, places, false, {}, 'c1').mcp.find((each) => each.name === 'ci')?.url).toBe(ci)
  })

  it('keeps a task on the installs it is pinned to', () => {
    const file = catalog()
    file.pins.ABC = { 'ABC-1': { 'huly@even-keel': 'a', strata: 's1' } }
    const got = sessionPackages(file, 'ABC', 'ABC-1', places)
    expect(got.installs).toEqual({ 'huly@even-keel': 'a', strata: 's1' })
    expect(got.mcp.map((each) => each.url)).toEqual([
      `http://127.0.0.1:4748${routeOf(places.projectId, 'huly@even-keel', 'a', 'huly')}`,
      `http://127.0.0.1:4748${routeOf(places.projectId, 'strata', 's1', 'strata')}`,
    ])
  })

  it('gives a task a package the project turned on after the pin, on its current install', () => {
    const file = catalog()
    file.pins.ABC = { 'ABC-1': { 'huly@even-keel': 'a' } }
    expect(sessionPackages(file, 'ABC', 'ABC-1', places).installs).toEqual({ 'huly@even-keel': 'a', strata: 's1' })
  })

  it('leaves out a pinned package the project turned off', () => {
    const file = catalog()
    file.pins.ABC = { 'ABC-1': { 'huly@even-keel': 'a', strata: 's1' } }
    file.projects.ABC!.off.push('strata')
    expect(sessionPackages(file, 'ABC', 'ABC-1', places).installs).toEqual({ 'huly@even-keel': 'a' })
  })

  it("gives a project chat, which has no task, the current installs whatever is pinned and no task in the tasks server's address (BTN-1694)", () => {
    const file = catalog()
    const tasks = { ...install('t1', []), servers: { tasks: { entry: { type: 'http', url: 'http://127.0.0.1:4748/tasks' }, npm: null } } }
    file.packages['tasks@even-keel'] = { kind: 'plugin', plugin: { name: 'tasks', marketplace: 'even-keel' }, default: false, settings: {}, installs: [tasks] }
    file.projects.ABC!.on.push('tasks@even-keel')
    file.pins.ABC = { 'ABC-1': { 'huly@even-keel': 'a' } }
    const got = sessionPackages(file, 'ABC', null, places)
    expect(got.installs).toEqual({ 'huly@even-keel': 'b', strata: 's1', 'tasks@even-keel': 't1' })
    expect(got.mcp.find((each) => each.name === 'tasks')?.url).toBe(`http://127.0.0.1:4748${routeOf(places.projectId, 'tasks@even-keel', 't1', 'tasks')}`)
  })

  it('takes the current install for a pin whose install is gone', () => {
    const file = catalog()
    file.pins.ABC = { 'ABC-1': { 'huly@even-keel': 'zzz', strata: 's1' } }
    expect(sessionPackages(file, 'ABC', 'ABC-1', places).installs).toEqual({ 'huly@even-keel': 'b', strata: 's1' })
  })
})

describe('sessionReach', () => {
  it('names the plugins and the gateway servers of the packages the project has on', () => {
    expect(sessionReach(catalog(), 'ABC')).toEqual({ plugins: ['huly@even-keel', 'pending@even-keel'], servers: ['plugin_huly_huly', 'strata'] })
  })

  it('leaves out a package the project turned off', () => {
    const file = catalog()
    file.projects.XYZ = { on: [], off: ['strata'], settings: {} }
    expect(sessionReach(file, 'XYZ')).toEqual({ plugins: ['pending@even-keel'], servers: [] })
  })
})

describe('installMarketplace', () => {
  it('is a marketplace of the install alone, its plugin in the folder beside it', () => {
    expect(installMarketplace('huly', 'b')).toEqual({ name: 'ek-b', owner: { name: 'Even Keel' }, plugins: [{ name: 'huly', source: './plugin' }] })
  })
})

describe('otherPlugins', () => {
  it('turns off every enabled plugin the set does not bring', () => {
    const enabled = [{ enabledPlugins: { 'huly@even-keel': true, 'playwright@official': true, 'old@official': false } }, { enabledPlugins: { 'local@x': true } }]
    expect(otherPlugins(enabled, ['huly@even-keel'])).toEqual({ 'playwright@official': false, 'local@x': false })
  })
})
