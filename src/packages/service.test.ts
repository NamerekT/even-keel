import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { notice } from '../notice/notice.js'
import { packageSettings, type ServerEntry } from './model.js'
import { installPinned, type NpxSpec } from './npm.js'
import { Packages, type PackagesDeps } from './service.js'
import { cleanFixture, fixture, fixtureDir } from './service.fixture.js'
import { loadPackages, savePackages } from './store.js'
import { PackageHub } from './hub.js'
import { routeOf } from './launch.js'

vi.mock('./npm.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./npm.js')>()
  return {
    ...actual,
    resolveVersion: vi.fn(async (spec: NpxSpec) => spec.range),
    installPinned: vi.fn(async (entry: ServerEntry, spec: NpxSpec, version: string, prefix: string) => {
      const home = join(prefix, 'node_modules', ...spec.name.split('/'))
      mkdirSync(home, { recursive: true })
      writeFileSync(join(home, 'package.json'), JSON.stringify({ name: spec.name, version, bin: 'index.js' }))
      const ws = version === '1.0.0' ? '8.0.0' : '8.1.0'
      writeFileSync(join(prefix, 'package-lock.json'), JSON.stringify({ packages: { '': {}, [`node_modules/${spec.name}`]: { version }, 'node_modules/ws': { version: ws } } }))
      return actual.pinnedServer(entry, spec, version, prefix)
    }),
  }
})

afterEach(() => {
  cleanFixture()
  vi.mocked(installPinned).mockClear()
})

describe('hub server routes', () => {
  it('lets a machine use hub routes without reading the hub credentials or resolving their local keys', async () => {
    const { packages, deps, plugin, file } = fixture()
    plugin('1.0.0', 'workitems', { url: 'https://example.com/mcp', headers: { Authorization: 'Bearer ${EXAMPLE_TOKEN}' } })
    await packages.install('tools@example')
    const hub = new PackageHub({ ...deps, catalog: () => loadPackages(file)!, poolOf: () => ({ EXAMPLE_TOKEN: 'fake-hub-only-key' }) })
    const routes = JSON.parse(JSON.stringify(hub.hubServers())) as string[]
    expect(routes).toHaveLength(1)
    expect(JSON.stringify(routes)).not.toContain('fake-hub-only-key')
    const localKeys = vi.fn(() => { throw new Error('the machine must not resolve a hub server') })
    const machine = new Packages({ ...deps, hub: false, hubServers: () => routes, poolOf: localKeys })
    expect(machine.view().projects.project?.cells['tools@example']?.problems.some((problem) => problem.kind === 'noKey')).toBe(false)
    expect(localKeys).not.toHaveBeenCalled()
    await Promise.all([machine.close(), hub.close(), packages.close()])
  })

  describe('a tracker server guarded from deletes (EKR-258)', () => {
    const problemsOf = (packages: Packages) => packages.view().projects.project!.cells['tools@example']!.problems
    const noKeys = (packages: Packages) => problemsOf(packages).filter((problem) => problem.kind === 'noKey')

    async function guarded(entry: ServerEntry, pool: NodeJS.ProcessEnv, trackers: PackagesDeps['rules']['trackers'] = []) {
      const { packages, deps, plugin, file } = fixture()
      const rules = { aliases: {}, trackers }
      plugin('1.0.0', 'workitems', entry)
      await packages.install('tools@example')
      const hub = new PackageHub({ ...deps, rules, catalog: () => loadPackages(file)!, poolOf: () => pool, refuseDeletes: () => 'Example' })
      const machine = (elsewhere: boolean) => new Packages({ ...deps, rules, hub: !elsewhere, hubServers: () => hub.owned().routes, hubMissing: () => hub.owned().missing })
      const [own, elsewhere] = [machine(false), machine(true)]
      onTestFinished(async () => void (await Promise.all([own.close(), elsewhere.close(), hub.close(), packages.close()])))
      return { hub, own, elsewhere }
    }
    const remote: ServerEntry = { url: 'https://example.com/mcp', headers: { Authorization: 'Bearer ${EXAMPLE_TOKEN}' } }

    it('is told without its key, on the hub and on a machine elsewhere, until the hub gets the key', async () => {
      const pool: NodeJS.ProcessEnv = {}
      const { hub, own, elsewhere } = await guarded(remote, pool)
      expect(hub.owned().routes).toHaveLength(1)
      expect(noKeys(own)).toEqual([{ kind: 'noKey', variables: ['EXAMPLE_TOKEN'] }])
      expect(own.unready('project')).toEqual(['tools@example'])
      expect(noKeys(elsewhere)).toEqual([{ kind: 'noKey', variables: ['EXAMPLE_TOKEN'] }])
      pool.EXAMPLE_TOKEN = 'fake-hub-key'
      expect(hub.owned().routes).toHaveLength(1)
      expect(noKeys(own)).toEqual([])
      expect(noKeys(elsewhere)).toEqual([])
    })

    it('names only the variables the hub lacks of a stdio tracker server', async () => {
      const tracker = { server: 'tools', variables: ['EXAMPLE_URL', 'EXAMPLE_TOKEN'], ready: (env: NodeJS.ProcessEnv) => Boolean(env.EXAMPLE_URL && env.EXAMPLE_TOKEN) }
      const { hub, own } = await guarded({ command: 'example-server' }, { EXAMPLE_URL: 'https://secret.example.com' }, [tracker])
      expect(noKeys(own)).toEqual([{ kind: 'noKey', variables: ['EXAMPLE_TOKEN'] }])
      expect(JSON.stringify(hub.owned())).not.toContain('secret.example.com')
    })
  })

  it('publishes secret-free paths for every retained install and follows the hub pool live', async () => {
    const { packages, deps, plugin, file, reload } = fixture()
    const pool: NodeJS.ProcessEnv = { EXAMPLE_TOKEN: 'fake-hub-key' }
    const pools = vi.fn(() => pool)
    deps.poolOf = pools
    plugin('1.0.0', 'workitems', { url: 'https://example.com/mcp', headers: { Authorization: 'Bearer ${EXAMPLE_TOKEN}' } })
    await packages.install('tools@example')
    const stored = loadPackages(file)!
    stored.pins.project = { 'ABC-1': { 'tools@example': stored.packages['tools@example']!.installs[0]!.id } }
    savePackages(file, stored)
    const hub = reload()
    plugin('2.0.0', 'workitems', { url: 'https://example.com/mcp', headers: { Authorization: 'Bearer ${EXAMPLE_TOKEN}' } })
    await hub.update('tools@example')
    pools.mockClear()
    const routes = hub.hubServers()
    expect(routes).toHaveLength(2)
    // The pool copies the whole environment: one copy per project for all its servers (BTN-1317).
    expect(pools).toHaveBeenCalledTimes(1)
    expect(routes.every((path) => path.startsWith('/mcp/project/'))).toBe(true)
    expect(JSON.stringify(routes)).not.toContain('fake-hub-key')
    delete pool.EXAMPLE_TOKEN
    expect(hub.hubServers()).toEqual([])
  })
})

describe('pinned servers across plugin updates', () => {
  const npx = (version: string): ServerEntry => ({ command: 'npx', args: ['-y', `example-mcp@${version}`] })
  // Install ids are Date.now() in base 36: two installs within one millisecond would share a folder.
  const tick = () => new Promise((done) => setTimeout(done, 5))

  it('keeps substituted argument credentials for gateway diagnostics after a reload', async () => {
    const { packages, deps, file, plugin } = fixture()
    plugin('1.0.0', 'all', { command: 'example-server', args: ['--key=${API_KEY}'] })
    await packages.install('tools@example')
    const install = loadPackages(file)!.packages['tools@example']!.installs[0]!
    let value = 'fake-pool-secret'
    const reloaded = new Packages({ ...deps, poolOf: () => ({ API_KEY: value }) })
    const route = { project: 'project', name: 'tools@example', install: install.id, server: 'tools' }
    expect(reloaded['target'](route)).toMatchObject({ entry: { args: ['--key=fake-pool-secret'] }, secrets: ['fake-pool-secret'] })
    value = 'fake-new-secret'
    expect(reloaded['target'](route)).toMatchObject({ entry: { args: ['--key=fake-new-secret'] }, secrets: ['fake-new-secret'] })
  })

  async function updated(server: ServerEntry, before?: (cache: string, id: string) => void) {
    const { packages, file, cache, plugin, lines } = fixture()
    plugin('1.0.0', 'all', npx('1.0.0'))
    await packages.install('tools@example')
    const old = loadPackages(file)!.packages['tools@example']!.installs[0]!
    before?.(cache, old.id)
    plugin('2.0.0', 'all', server)
    await tick()
    await packages.update('tools@example')
    const installs = loadPackages(file)!.packages['tools@example']!.installs
    return { install: installs.at(-1)!, home: join(cache, 'tools@example', installs.at(-1)!.id, 'servers', 'tools'), packages, lines }
  }

  it('logs the dependencies a new npm version changed and counts them on the page', async () => {
    const { packages, lines } = await updated(npx('1.1.0'))
    expect(lines).toContain('packages: tools@example/tools: dependencies changed: ws 8.0.0 → 8.1.0')
    expect(packages.view().packages[0]!.note).toEqual({ code: 'packages.updatedDependencies', params: { name: 'tools@example', version: '2.0.0', changed: 1 } })
  })

  it('says nothing of dependencies when a copy kept them', async () => {
    const { packages, lines } = await updated(npx('1.0.0'))
    expect(lines.some((line) => line.includes('dependencies changed'))).toBe(false)
    expect(packages.view().packages[0]!.note?.code).toBe('packages.updated')
  })

  it('runs no install scripts until the package allows them, and Update installs anew after the switch', async () => {
    const { packages, file, plugin } = fixture()
    plugin('1.0.0', 'all', npx('1.0.0'))
    await packages.install('tools@example')
    expect(vi.mocked(installPinned).mock.calls[0]![4]).toBe(false)
    expect(packages.view().packages[0]!.scripts).toBe(false)
    packages.setScripts('tools@example', true)
    expect(packages.view().packages[0]!.scripts).toBe(true)
    await tick()
    await packages.update('tools@example')
    expect(installPinned).toHaveBeenCalledTimes(2)
    expect(vi.mocked(installPinned).mock.calls[1]![4]).toBe(true)
    const record = loadPackages(file)!.packages['tools@example']!
    expect(record.scripts).toBe(true)
    expect(record.installs.at(-1)!.scripts).toBe(true)
    await tick()
    await packages.update('tools@example')
    expect(packages.view().packages[0]!.note?.code).toBe('packages.upToDate')
  })

  it('names a stdio server whose command is not pinned, and has no scripts switch without an npm server', async () => {
    const { packages, plugin } = fixture()
    plugin('1.0.0', 'all', { command: 'uvx', args: ['example-server'] })
    await packages.install('tools@example')
    expect(packages.view().packages[0]!.unpinned).toEqual(['tools'])
    expect(packages.view().packages[0]!.scripts).toBeNull()
    plugin('2.0.0', 'all', npx('1.0.0'))
    await tick()
    await packages.update('tools@example')
    expect(packages.view().packages[0]!.unpinned).toEqual([])
  })

  it('does not count an HTTP server as unpinned', async () => {
    const { packages, plugin } = fixture()
    plugin('1.0.0', 'all', { type: 'http', url: 'https://example.com/mcp' })
    await packages.install('tools@example')
    expect(packages.view().packages[0]!.unpinned).toEqual([])
  })

  it('copies a server of the same version from the previous install', async () => {
    const { install, home } = await updated(npx('1.0.0'))
    expect(installPinned).toHaveBeenCalledTimes(1)
    expect(install.version).toBe('2.0.0')
    const bin = join(home, 'node_modules', 'example-mcp', 'index.js')
    expect(install.servers.tools!.entry.args).toEqual([bin])
    expect(existsSync(join(home, 'node_modules', 'example-mcp', 'package.json'))).toBe(true)
  })

  it('installs a new npm version through npm', async () => {
    const { install } = await updated(npx('1.1.0'))
    expect(installPinned).toHaveBeenCalledTimes(2)
    expect(install.servers.tools!.npm).toEqual({ name: 'example-mcp', version: '1.1.0' })
  })

  it('installs through npm when the previous install lost its folder', async () => {
    const { home } = await updated(npx('1.0.0'), (cache, id) => rmSync(join(cache, 'tools@example', id, 'servers'), { recursive: true, force: true }))
    expect(installPinned).toHaveBeenCalledTimes(2)
    expect(vi.mocked(installPinned).mock.calls[1]![3]).toBe(home)
  })
})

describe('package settings across updates', () => {
  it('takes new defaults without storing them and keeps explicit package and project values after restart', async () => {
    const { packages, file, plugin, reload } = fixture()
    await packages.install('tools@example')
    expect(loadPackages(file)!.packages['tools@example']!.settings).toEqual({})
    expect(packages.view().packages[0]!.settings).toEqual({ TOOLSETS: 'workitems,milestones', MODE: 'fast' })
    packages.setSetting('tools@example', 'MODE', 'careful')
    packages.setSetting('tools@example', 'TOOLSETS', 'projects', 'project')
    plugin('2.0.0', 'issues,milestones')
    await packages.update('tools@example')
    const view = reload().view()
    expect(view.packages[0]!.settings).toEqual({ TOOLSETS: 'issues,milestones', MODE: 'careful' })
    expect(view.projects.project!.cells['tools@example']!.own).toEqual({ TOOLSETS: 'projects' })
  })

  it('never sends a secret setting to the page, and still drops a project value equal to the inherited one', async () => {
    const { packages, file, deps } = fixture()
    const put = (path: string, value: unknown) => writeFileSync(join(deps.ownDir, path), JSON.stringify(value))
    put('plugin/.mcp.json', { mcpServers: { tools: { command: 'example-server', env: { API_KEY: 'fake-key', MODE: 'fast', ENDPOINT_TOKEN: '${ENDPOINT_TOKEN}' } } } })
    await packages.install('tools@example')
    packages.setSetting('tools@example', 'MODE', 'Bearer fake-token-123', 'project')
    packages.setSetting('tools@example', 'API_KEY', 'fake-key', 'project')
    const view = packages.view()
    expect(view.packages[0]!.settings).toEqual({ API_KEY: null, MODE: 'fast' })
    expect(view.projects.project!.cells['tools@example']!.own).toEqual({ MODE: null })
    expect(JSON.stringify(view)).not.toMatch(/fake-key|fake-token/)
    expect(loadPackages(file)!.projects.project!.settings).toEqual({ 'tools@example': { MODE: 'Bearer fake-token-123' } })
  })

  it('hides an HTTP server header named like a credential', async () => {
    const { packages } = fixture()
    packages.addServer('remote', { type: 'http', url: 'https://mcp.example.com/mcp', headers: { Authorization: 'Bearer fake-token-123', 'X-Workspace': 'demo' } })
    const remote = packages.view().packages.find((each) => each.name === 'remote')!
    expect(remote.settings).toEqual({ Authorization: null, 'X-Workspace': 'demo' })
  })

  it('adds a server from the catalog off in every project', async () => {
    const { packages, file } = fixture()
    packages.addServer('remote', { type: 'http', url: 'https://mcp.example.com/mcp' })
    const stored = loadPackages(file)!
    expect(stored.packages.remote!.default).toBe(false)
    expect(Object.values(stored.projects).some((set) => set.on.includes('remote'))).toBe(false)
  })

  it('removes inherited values on save and resets both levels to their inherited defaults', async () => {
    const { packages, file, plugin } = fixture()
    await packages.install('tools@example')
    packages.setSetting('tools@example', 'MODE', 'fast')
    packages.setSetting('tools@example', 'TOOLSETS', 'workitems,milestones', 'project')
    expect(loadPackages(file)!.packages['tools@example']!.settings).toEqual({})
    expect(loadPackages(file)!.projects.project!.settings).toEqual({})
    packages.setSetting('tools@example', 'MODE', 'careful')
    packages.setSetting('tools@example', 'TOOLSETS', 'projects', 'project')
    packages.setSetting('tools@example', 'MODE', null)
    packages.setSetting('tools@example', 'TOOLSETS', null, 'project')
    plugin('2.0.0', 'issues,milestones')
    await packages.update('tools@example')
    expect(packages.view().projects.project!.cells['tools@example']!.own).toEqual({})
    expect(packages.view().packages[0]!.settings).toEqual({ TOOLSETS: 'issues,milestones', MODE: 'fast' })
  })

  it('leaves pinned installs on their own defaults', async () => {
    const { packages, file, plugin, reload } = fixture()
    await packages.install('tools@example')
    const stored = loadPackages(file)!
    const old = stored.packages['tools@example']!.installs[0]!
    stored.pins.project = { 'ABC-1': { 'tools@example': old.id } }
    savePackages(file, stored)
    const next = reload()
    plugin('2.0.0', 'issues,milestones')
    await next.update('tools@example')
    const updated = loadPackages(file)!
    expect(packageSettings(updated.packages['tools@example']!)).toEqual({ TOOLSETS: 'issues,milestones', MODE: 'fast' })
    const target = next['target']({ project: 'project', name: 'tools@example', install: old.id, server: 'tools' })
    expect(target!.entry.env).toEqual({ TOOLSETS: 'workitems,milestones', MODE: 'fast' })
  })

  it('keeps a package override when that setting gets a new default', async () => {
    const { packages, file, plugin, reload } = fixture()
    await packages.install('tools@example')
    packages.setSetting('tools@example', 'TOOLSETS', 'custom')
    plugin('2.0.0', 'issues,milestones')
    await packages.update('tools@example')
    expect(reload().view().packages[0]!.settings.TOOLSETS).toBe('custom')
    expect(loadPackages(file)!.packages['tools@example']!.settings).toEqual({ TOOLSETS: 'custom' })
  })

  it('preserves each server default when a plugin has several servers with the same setting name', async () => {
    const { packages, file, reload } = fixture()
    await packages.install('tools@example')
    const stored = loadPackages(file)!
    const install = stored.packages['tools@example']!.installs[0]!
    install.servers.second = { entry: { command: 'other-server', env: { TOOLSETS: 'different' } }, npm: null }
    savePackages(file, stored)
    const next = reload()
    expect(next['target']({ project: 'project', name: 'tools@example', install: install.id, server: 'tools' })!.entry.env).toEqual({ TOOLSETS: 'workitems,milestones', MODE: 'fast' })
  })
})

describe('a task pins versions, not the set (BTN-706)', () => {
  const install = (id: string, servers: string[]) => ({
    id, version: '1.0.0', at: '2026-11-02T07:00:00.000Z', extras: true,
    servers: Object.fromEntries(servers.map((name) => [name, { entry: { command: 'node' }, npm: null }])),
  })

  function pinned() {
    const { file, cache, reload } = fixture()
    savePackages(file, {
      packages: {
        'tools@example': { kind: 'plugin', plugin: { name: 'tools', marketplace: 'example' }, default: true, settings: {}, installs: [install('old', ['tools']), install('new', ['tools'])] },
        'extra@example': { kind: 'plugin', plugin: { name: 'extra', marketplace: 'example' }, default: false, settings: {}, installs: [install('e1', ['extra'])] },
      },
      projects: {},
      pins: { project: { 'ABC-1': { 'tools@example': 'old' } } },
    })
    for (const [name, id] of [['tools@example', 'old'], ['tools@example', 'new'], ['extra@example', 'e1']]) mkdirSync(join(cache, name!, id!, 'plugin'), { recursive: true })
    return { packages: reload(), file, cache }
  }
  const enabled = [{ enabledPlugins: { 'tools@example': true, 'extra@example': true } }]

  it('gives a later package to the task on its current install and adds it to the pin, the pinned one staying old', () => {
    const { packages, file } = pinned()
    packages.choose('project', 'extra@example', 'on')
    const start = packages.startOf('project', 'ABC-1', 'claude')
    expect(start.plugins.map((each) => [each.package, each.marketplace])).toEqual([['tools@example', 'ek-old'], ['extra@example', 'ek-e1']])
    expect(loadPackages(file)!.pins.project).toEqual({ 'ABC-1': { 'tools@example': 'old', 'extra@example': 'e1' } })
    expect(packages.otherPlugins('project', 'ABC-1', enabled)).toEqual({})
  })

  it('drops a package the project turned off from the pin, and its old install with it', () => {
    const { packages, file, cache } = pinned()
    packages.choose('project', 'tools@example', 'off')
    packages.choose('project', 'extra@example', 'on')
    expect(packages.startOf('project', 'ABC-1', 'claude').plugins.map((each) => each.package)).toEqual(['extra@example'])
    const stored = loadPackages(file)!
    expect(stored.pins.project).toEqual({ 'ABC-1': { 'extra@example': 'e1' } })
    expect(stored.packages['tools@example']!.installs.map((each) => each.id)).toEqual(['new'])
    expect(existsSync(join(cache, 'tools@example', 'old'))).toBe(false)
    expect(packages.otherPlugins('project', 'ABC-1', enabled)).toEqual({ 'tools@example': false })
  })

  it("gives the chat menu the task's pinned plugin folders and a project chat's current ones, changing no pin (BTN-1695)", () => {
    const { packages, file, cache } = pinned()
    packages.choose('project', 'extra@example', 'on')
    expect(packages.pluginFolders('project', 'ABC-1')).toEqual([
      { plugin: 'tools', dir: join(cache, 'tools@example', 'old', 'plugin') },
      { plugin: 'extra', dir: join(cache, 'extra@example', 'e1', 'plugin') },
    ])
    expect(packages.pluginFolders('project', null).map((each) => each.dir)).toEqual([join(cache, 'tools@example', 'new', 'plugin'), join(cache, 'extra@example', 'e1', 'plugin')])
    expect(loadPackages(file)!.pins.project).toEqual({ 'ABC-1': { 'tools@example': 'old' } })
  })

  it("gives a project chat's menu its own choice over the project's set (BTN-1716)", () => {
    const { packages, cache } = pinned()
    expect(packages.pluginFolders('project', null, { 'tools@example': false, 'extra@example': true }).map((each) => each.dir)).toEqual([
      join(cache, 'extra@example', 'e1', 'plugin'),
    ])
  })
})

describe('servers before the gateway listens (BTN-1225)', () => {
  it('counts an installed server as probing, not silent, until the gateway listens, then asks it', async () => {
    const { deps } = fixture()
    let changes = 0
    const packages = new Packages({ ...deps, onChange: () => void changes++ })
    await packages.install('tools@example')
    const problems = () => packages.view().projects.project!.cells['tools@example']!.problems.map((problem) => problem.kind)
    expect(problems()).toEqual(['probing'])
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(problems()).toEqual(['probing'])
    changes = 0
    await packages.start()
    expect(changes).toBeGreaterThan(0)
    await packages.close()
  })
})

describe('the browser of the machine (BTN-2207)', () => {
  const withBrowser = async () => {
    const { deps, plugin, file } = fixture()
    plugin('1.0.0', '', { type: 'http', url: 'http://127.0.0.1:4748/browser' })
    const why = notice('browser.installing', {})
    const host = { want: vi.fn(), problem: vi.fn(() => why), sites: vi.fn(async () => []), signOut: vi.fn(async () => {}), close: vi.fn(async () => {}) }
    const packages = new Packages({ ...deps, browser: { mcp: { handle: async () => null }, host } })
    await packages.install('tools@example')
    return { packages, host, why, file }
  }

  it('is asked for only while a project has its package on, and what keeps it does not hold the chain', async () => {
    const { packages, host, why } = await withBrowser()
    const cell = () => packages.view().projects.project!.cells['tools@example']!
    expect(cell().problems).toContainEqual({ kind: 'browser', notice: why })
    expect(packages.unready('project')).toEqual([])
    expect(host.want).toHaveBeenCalled()
    packages.choose('project', 'tools@example', 'off')
    host.want.mockClear()
    expect(cell().problems).toEqual([])
    expect(host.want).not.toHaveBeenCalled()
    await packages.close()
  })

  it("signs out of the project's sites, and closes with the packages", async () => {
    const { packages, host } = await withBrowser()
    await packages.signOutBrowser('project', { keep: [] })
    expect(host.signOut).toHaveBeenCalledExactlyOnceWith('project', { keep: [] })
    expect(host.close).not.toHaveBeenCalled()
    await packages.close()
    expect(host.close).toHaveBeenCalledOnce()
  })
})

describe('packages only the user can make ready', () => {
  it('names an enabled package until it is installed', async () => {
    const { packages } = fixture()
    expect(packages.unready('project')).toEqual(['tools@example'])
    await packages.install('tools@example')
    expect(packages.unready('project')).toEqual([])
  })
})

describe('one pass of reads (BTN-1254)', () => {
  it('checks a project once in a pass, with its key pool built once, and anew outside it', async () => {
    const { deps } = fixture()
    const poolOf = vi.fn(() => ({}))
    const packages = new Packages({ ...deps, poolOf })
    await packages.install('tools@example')
    const ask = () => [packages.unready('project'), packages.trackerMissing('project'), packages.blocked('project')]
    poolOf.mockClear()
    packages.pass(() => {
      ask()
      ask()
    })
    expect(poolOf).toHaveBeenCalledTimes(1)
    poolOf.mockClear()
    ask()
    expect(poolOf).toHaveBeenCalledTimes(3)
    await packages.close()
  })
})

describe('the key names of the packages (BTN-2158)', () => {
  it('are read once in a synchronous run, anew after a change saved in it and in the next run', async () => {
    const { packages, plugin } = fixture()
    plugin('1.0.0', 'workitems', { url: 'https://example.com/mcp', headers: { Authorization: 'Bearer ${EXAMPLE_TOKEN}' } })
    await packages.install('tools@example')
    const names = packages.keyNames()
    expect(names).toEqual(['EXAMPLE_TOKEN'])
    expect(packages.keyNames()).toBe(names)
    packages.remove('tools@example')
    expect(packages.keyNames()).toEqual([])
    await Promise.resolve()
    expect(packages.keyNames()).toEqual([])
    await packages.close()
  })
})

describe('Check all and the Update a row shows (EKR-127)', () => {
  function remote(home: string, version: string) {
    const put = (path: string, value: unknown) => {
      mkdirSync(dirname(join(home, path)), { recursive: true })
      writeFileSync(join(home, path), JSON.stringify(value))
    }
    put('global/plugins/known_marketplaces.json', {
      remote: { source: { source: 'github', repo: 'example/remote' }, installLocation: join(home, 'market'), lastUpdated: '2026-11-17T00:00:00.000Z' },
    })
    put('market/.claude-plugin/marketplace.json', { name: 'remote', plugins: [{ name: 'web', source: './web' }] })
    put('market/web/.claude-plugin/plugin.json', { name: 'web', version })
  }

  it('drops the version the marketplace offered once the install is delivered, though the offer was read before it', async () => {
    const { packages, plugin } = fixture()
    let now = Date.parse('2026-11-17T00:00:00Z')
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now)
    onTestFinished(() => clock.mockRestore())
    plugin('build-a', 'all')
    await packages.install('tools@example')
    plugin('build-b', 'all')
    now += 61_000
    expect(packages.view().packages[0]!.latest).toBe('build-b')
    plugin('build-c', 'all')
    now += 1_000
    await packages.update('tools@example')
    expect(packages.view().packages[0]).toMatchObject({ version: 'build-c', latest: null })
  })

  it('fetches each fetched marketplace of an installed plugin once, installs nothing and shows the newer version at once', async () => {
    const { deps, file } = fixture()
    remote(fixtureDir(), '1.0.0')
    const stored = loadPackages(file)!
    stored.packages['web@remote'] = { kind: 'plugin', plugin: { name: 'web', marketplace: 'remote' }, default: true, settings: {}, installs: [] }
    savePackages(file, stored)
    const updateMarketplace = vi.fn(async (_marketplace: string) => remote(fixtureDir(), '1.1.0'))
    const packages = new Packages({ ...deps, updateMarketplace })
    await packages.install('tools@example')
    await packages.install('web@remote')
    expect(packages.view().packages.find((each) => each.name === 'web@remote')!.latest).toBeNull()
    await packages.checkAll()
    expect(updateMarketplace.mock.calls).toEqual([['remote']])
    const web = packages.view().packages.find((each) => each.name === 'web@remote')!
    expect(web).toMatchObject({ version: '1.0.0', latest: '1.1.0' })
    expect(loadPackages(file)!.packages['web@remote']!.installs).toHaveLength(1)
  })

  it('tries every marketplace and names the first that failed', async () => {
    const { deps, file } = fixture()
    remote(fixtureDir(), '1.0.0')
    const stored = loadPackages(file)!
    stored.packages['web@remote'] = { kind: 'plugin', plugin: { name: 'web', marketplace: 'remote' }, default: true, settings: {}, installs: [] }
    savePackages(file, stored)
    const packages = new Packages({ ...deps, updateMarketplace: async () => { throw new Error('offline') } })
    await packages.install('web@remote')
    await expect(packages.checkAll()).rejects.toMatchObject({ notice: { code: 'packages.marketplaceUpdate', params: { marketplace: 'remote' } } })
  })
})

describe('adding the manual Claude marketplace', () => {
  it('explains a missing Claude executable without exposing spawn ENOENT', async () => {
    const { deps } = fixture()
    deps.addMarketplace = async () => { throw Object.assign(new Error('spawn claude ENOENT'), { code: 'ENOENT' }) }
    await expect(new Packages(deps).addMarketplace()).rejects.toMatchObject({ notice: { code: 'packages.marketplaceCliMissing' } })
  })

  it('keeps other command errors and allows a retry after failure', async () => {
    const { deps } = fixture()
    deps.addMarketplace = vi.fn().mockRejectedValueOnce(new Error('permission denied')).mockResolvedValueOnce(undefined)
    const packages = new Packages(deps)
    await expect(packages.addMarketplace()).rejects.toMatchObject({ notice: { code: 'packages.marketplaceAdd', detail: 'permission denied' } })
    await expect(packages.addMarketplace()).resolves.toBeUndefined()
  })
})

describe('a new project gets the tasks package on (BTN-1028)', () => {
  const TASKS = 'tasks@example'

  /** The fixture's marketplace with the tasks plugin next to `tools` when `offered`, and the catalog as `catalog` leaves it. */
  function withTasks(offered: boolean, catalog: (file: ReturnType<typeof loadPackages> & object) => void = () => {}, tracker: ReturnType<PackagesDeps['tracker']> | null = { server: 'huly', required: true, also: 'tasks' }, repos?: Record<string, string>) {
    const { deps: base, file, lines } = fixture()
    const deps = { ...base, tracker: () => tracker ?? undefined, ...(repos === undefined ? {} : { repos }) }
    const home = dirname(deps.ownDir)
    const put = (path: string, value: unknown) => {
      mkdirSync(dirname(join(home, path)), { recursive: true })
      writeFileSync(join(home, path), JSON.stringify(value))
    }
    if (offered) {
      put('own/.claude-plugin/marketplace.json', { name: 'example', plugins: [{ name: 'tools', source: './plugin' }, { name: 'tasks', source: './tasks' }] })
      put('own/tasks/.claude-plugin/plugin.json', { name: 'tasks', version: '1.0.0' })
      put('own/tasks/.mcp.json', { mcpServers: { tasks: { type: 'http', url: 'http://127.0.0.1:4748/tasks' } } })
    }
    const saved = loadPackages(file)!
    catalog(saved)
    savePackages(file, saved)
    return { packages: new Packages(deps), file, lines }
  }
  const tasksInstall = { id: 't1', version: '1.0.0', at: '2026-11-01T00:00:00.000Z', extras: true, servers: { tasks: { entry: { url: 'http://127.0.0.1:4748/tasks' }, npm: null } } }

  it('adds the plugin of the own marketplace to the catalog, off by default and on in the project, installing it', async () => {
    const { packages, file } = withTasks(true)
    packages.turnOnTasks('project')
    const saved = loadPackages(file)!
    expect(saved.packages[TASKS]).toMatchObject({ kind: 'plugin', plugin: { name: 'tasks', marketplace: 'example' }, default: false })
    expect(saved.projects.project?.on).toEqual([TASKS])
    await vi.waitFor(() => expect(packages.bringsServer('project', 'tasks')).toBe(true))
  })

  it('turns on the package the catalog has already, adding none', () => {
    const { packages, file } = withTasks(true, (saved) => {
      saved.packages[TASKS] = { kind: 'plugin', plugin: { name: 'tasks', marketplace: 'example' }, default: false, settings: {}, installs: [tasksInstall] }
    })
    packages.turnOnTasks('project')
    expect(loadPackages(file)!.projects.project?.on).toEqual([TASKS])
    expect(packages.bringsServer('project', 'tasks')).toBe(true)
  })

  it('turns on another package of the catalog that brings the server when the plugin is not there', () => {
    const { packages, file } = withTasks(false, (saved) => {
      saved.packages['own-tasks'] = { kind: 'mcp', server: { url: 'http://127.0.0.1:4748/tasks' }, default: false, settings: {}, installs: [tasksInstall] }
    })
    packages.turnOnTasks('project')
    expect(loadPackages(file)!.projects.project?.on).toEqual(['own-tasks'])
  })

  it('leaves the set as it is when a package already brings the server', () => {
    const { packages, file } = withTasks(true, (saved) => {
      saved.packages['own-tasks'] = { kind: 'mcp', server: { url: 'http://127.0.0.1:4748/tasks' }, default: true, settings: {}, installs: [tasksInstall] }
    })
    packages.turnOnTasks('project')
    expect(loadPackages(file)!.projects.project).toBeUndefined()
    expect(loadPackages(file)!.packages[TASKS]).toBeUndefined()
  })

  it('turns it on for the built-in tracker, whose own server it is', () => {
    const { packages, file } = withTasks(true, () => {}, { server: 'tasks', required: true })
    packages.turnOnTasks('project')
    expect(loadPackages(file)!.projects.project?.on).toEqual([TASKS])
  })

  it("takes the tracker the hub names over a brief that has no new project yet (EKR-195)", () => {
    const { packages, file } = withTasks(true, () => {}, null)
    packages.turnOnTasks('project', { server: 'tasks', required: true })
    expect(loadPackages(file)!.projects.project?.on).toEqual([TASKS])
  })

  it.each([false, true])("turns it on while the own machine's config copy has no new project yet, the plugin in the catalog: %s (EKR-199)", (inCatalog) => {
    const { packages, file, lines } = withTasks(true, (saved) => {
      if (inCatalog) saved.packages[TASKS] = { kind: 'plugin', plugin: { name: 'tasks', marketplace: 'example' }, default: false, settings: {}, installs: [tasksInstall] }
    }, null, {})
    packages.turnOnTasks('project', { server: 'tasks', required: true })
    expect(loadPackages(file)!.projects.project?.on).toEqual([TASKS])
    expect(lines.filter((line) => line.includes('not turned on'))).toEqual([])
  })

  it('leaves a project whose tracker is unknown as it is, with a log line (EKR-195)', () => {
    const { packages, file, lines } = withTasks(true, () => {}, null)
    packages.turnOnTasks('project')
    expect(loadPackages(file)!.projects.project).toBeUndefined()
    expect(lines.some((line) => line.includes('project') && line.includes('tracker'))).toBe(true)
  })

  it.each([null, { server: 'other', required: true }])('leaves a project whose tracker it does not serve as it is: %o', (tracker) => {
    const { packages, file } = withTasks(true, () => {}, tracker)
    packages.turnOnTasks('project')
    expect(loadPackages(file)!.projects.project).toBeUndefined()
  })

  it('leaves the set as it is, with a log line, when nothing brings the server', () => {
    const { packages, file, lines } = withTasks(false)
    packages.turnOnTasks('project')
    expect(loadPackages(file)!.projects.project).toBeUndefined()
    expect(lines.some((line) => line.includes('tasks'))).toBe(true)
  })

  describe('follows a newer version in Even Keel’s marketplace by itself (BTN-1400)', () => {
    const older = { ...tasksInstall, version: '0.9.0' }
    const versions = (file: string) => loadPackages(file)!.packages[TASKS]!.installs.map((each) => each.version)

    it('installs it on start, off in a project or not, with a line in the log, and a running task keeps its pin', async () => {
      const { packages, file, lines } = withTasks(true, (saved) => {
        saved.packages[TASKS] = { kind: 'plugin', plugin: { name: 'tasks', marketplace: 'example' }, default: true, settings: {}, installs: [older] }
        saved.projects.project = { on: [], off: [TASKS], settings: {} }
        saved.pins.project = { 'ABC-1': { [TASKS]: 't1' } }
      })
      await packages.start()
      await vi.waitFor(() => expect(versions(file)).toEqual(['0.9.0', '1.0.0']))
      expect(loadPackages(file)!.pins.project).toEqual({ 'ABC-1': { [TASKS]: 't1' } })
      expect(loadPackages(file)!.projects.project?.off).toEqual([TASKS])
      expect(lines.filter((line) => line.includes(`${TASKS} 1.0.0 in`) && line.includes('0.9.0'))).toHaveLength(1)
      await packages.close()
    })

    it('leaves a removed package as it was', async () => {
      const { packages, file } = withTasks(true, (saved) => {
        saved.packages[TASKS] = { kind: 'plugin', plugin: { name: 'tasks', marketplace: 'example' }, default: true, settings: {}, installs: [older], removed: true }
        // A running task holds the removed package's install, so its record stays.
        saved.pins.project = { 'ABC-1': { [TASKS]: 't1' } }
      })
      await packages.start()
      await new Promise((resolve) => setTimeout(resolve, 100))
      expect(versions(file)).toEqual(['0.9.0'])
      expect(loadPackages(file)!.packages[TASKS]!.removed).toBe(true)
      await packages.close()
    })
  })
})

describe('the built-in agent-bridge package (BTN-986)', () => {
  const BRIDGE = 'agent-bridge@example'

  /** The fixture's marketplace with the agent-bridge plugin next to `tools`, and the catalog as `catalog` leaves it. */
  function withBridge(catalog: (file: ReturnType<typeof loadPackages> & object) => void, options: { version?: string; hub?: boolean } = {}) {
    const { deps, file, lines } = fixture()
    const home = dirname(deps.ownDir)
    const put = (path: string, value: unknown) => {
      mkdirSync(dirname(join(home, path)), { recursive: true })
      writeFileSync(join(home, path), JSON.stringify(value))
    }
    const offer = (version: string) => put('own/agent-bridge/.claude-plugin/plugin.json', { name: 'agent-bridge', version })
    put('own/.claude-plugin/marketplace.json', { name: 'example', plugins: [{ name: 'tools', source: './plugin' }, { name: 'agent-bridge', source: './agent-bridge' }] })
    offer(options.version ?? '1.0.0')
    put('own/agent-bridge/hooks/hooks.json', { hooks: {} })
    const saved = loadPackages(file)!
    catalog(saved)
    savePackages(file, saved)
    return { packages: new Packages({ ...deps, ...(options.hub === undefined ? {} : { hub: options.hub }) }), file, lines, offer }
  }

  describe('a newer version in Even Keel’s marketplace (BTN-1332)', () => {
    const old = { id: 'a1', version: '1.4.0', at: '2026-11-17T00:00:00.000Z', servers: {}, extras: true }
    const pinnedOld = (saved: ReturnType<typeof loadPackages> & object) => {
      saved.packages[BRIDGE] = { kind: 'plugin', plugin: { name: 'agent-bridge', marketplace: 'example' }, default: true, settings: {}, installs: [old] }
      saved.pins.project = { 'ABC-1': { [BRIDGE]: 'a1' } }
    }
    const versions = (file: string) => loadPackages(file)!.packages[BRIDGE]!.installs.map((each) => each.version)

    it('becomes the current install on start, with a line in the log, and a running task keeps its pin', async () => {
      const { packages, file, lines } = withBridge(pinnedOld, { version: '1.5.0' })
      await packages.start()
      await vi.waitFor(() => expect(versions(file)).toEqual(['1.4.0', '1.5.0']))
      expect(loadPackages(file)!.pins.project).toEqual({ 'ABC-1': { [BRIDGE]: 'a1' } })
      expect(lines.filter((line) => line.includes(`${BRIDGE} 1.5.0 in`) && line.includes('1.4.0'))).toHaveLength(1)
      await packages.close()
    })

    it('is picked up by the check once a minute while the service runs', async () => {
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
      onTestFinished(() => void vi.useRealTimers())
      const { packages, file, offer } = withBridge(pinnedOld, { version: '1.4.0' })
      await packages.start()
      expect(versions(file)).toEqual(['1.4.0'])
      offer('1.5.0')
      vi.advanceTimersByTime(60_000)
      await vi.waitFor(() => expect(versions(file)).toEqual(['1.4.0', '1.5.0']))
      await packages.close()
    })

    it('is left to the hub on a machine elsewhere, which follows the hub’s install', async () => {
      const { packages, file } = withBridge(pinnedOld, { version: '1.5.0', hub: false })
      await packages.start()
      await new Promise((resolve) => setTimeout(resolve, 100))
      expect(versions(file)).toEqual(['1.4.0'])
      await packages.close()
    })
  })

  it('joins a catalog that lacks it, on in every project, with a line in the log', () => {
    const { packages, file, lines } = withBridge(() => {})
    expect(loadPackages(file)!.packages[BRIDGE]).toMatchObject({ kind: 'plugin', plugin: { name: 'agent-bridge', marketplace: 'example' }, default: true })
    expect(packages.reach('project').plugins).toContain(BRIDGE)
    expect(lines.filter((line) => line.includes(BRIDGE))).toHaveLength(1)
  })

  it('comes back when removed, off by default or off in a project, keeping its installs', () => {
    const install = { id: 'a1', version: '1.0.0', at: '2026-11-01T00:00:00.000Z', servers: {}, extras: true }
    const { packages, file } = withBridge((saved) => {
      saved.packages[BRIDGE] = { kind: 'plugin', plugin: { name: 'agent-bridge', marketplace: 'example' }, default: false, settings: {}, installs: [install], removed: true }
      saved.projects.project = { on: [], off: [BRIDGE], settings: {} }
    })
    const restored = loadPackages(file)!
    expect(restored.packages[BRIDGE]).toMatchObject({ default: true, installs: [install] })
    expect(restored.packages[BRIDGE]!.removed).toBeUndefined()
    expect(restored.projects.project).toBeUndefined()
    expect(packages.reach('project').plugins).toContain(BRIDGE)
  })

  it('leaves a catalog that already has it as it was, without a log line', () => {
    const { lines } = withBridge((saved) => {
      saved.packages[BRIDGE] = { kind: 'plugin', plugin: { name: 'agent-bridge', marketplace: 'example' }, default: true, settings: {}, installs: [] }
    })
    expect(lines.filter((line) => line.includes(BRIDGE))).toEqual([])
  })

  it('refuses to turn it off in a project, by default or to remove it', () => {
    const { packages } = withBridge(() => {})
    const builtIn = { notice: expect.objectContaining({ code: 'packages.builtIn' }) }
    expect(() => packages.choose('project', BRIDGE, 'off')).toThrow(expect.objectContaining(builtIn))
    expect(() => packages.setDefault(BRIDGE, false)).toThrow(expect.objectContaining(builtIn))
    expect(() => packages.remove(BRIDGE)).toThrow(expect.objectContaining(builtIn))
    expect(packages.view().packages.find((each) => each.name === BRIDGE)?.builtIn).toBe(true)
    expect(packages.view().packages.find((each) => each.name === 'tools@example')?.builtIn).toBe(false)
  })
})

describe("a machine elsewhere follows the hub's catalog (BTN-1299)", () => {
  const npx = (version: string): ServerEntry => ({ command: 'npx', args: ['-y', `example-mcp@${version}`] })
  const tick = () => new Promise((done) => setTimeout(done, 5))
  const fileOf = (name: string) => join(fixtureDir(), name, 'packages.json')
  const machineOf = (deps: PackagesDeps, name = 'machine') =>
    new Packages({ ...deps, hub: false, hubServers: () => [], file: fileOf(name), cache: join(fixtureDir(), name, 'packages'), tracker: () => ({ server: 'tools', required: true }) })
  const settled = async (machine: Packages) => {
    for (let waited = 0; machine.installingOf('project').length > 0; waited += 10) {
      if (waited > 10_000) throw new Error('still installing')
      await new Promise((done) => setTimeout(done, 10))
    }
  }

  it('installs what its project gets under the hub install ids, so the tracker server is no longer missing', async () => {
    const { packages: hub, deps } = fixture()
    hub.setDefault('tools@example', false)
    hub.choose('project', 'tools@example', 'on')
    await hub.install('tools@example')
    const machine = machineOf(deps)
    expect(machine.trackerMissing('project')).toBe('tools')
    machine.follow(hub.catalogFor(['project'], []))
    await settled(machine)
    const theirs = loadPackages(deps.file)!.packages['tools@example']!.installs[0]!
    const mine = loadPackages(fileOf('machine'))!
    expect(mine.packages['tools@example']!.installs.map((each) => each.id)).toEqual([theirs.id])
    expect(mine.projects).toEqual({ project: { on: ['tools@example'], off: [], settings: {} } })
    expect(existsSync(join(fixtureDir(), 'machine', 'packages', 'tools@example', theirs.id))).toBe(true)
    expect(machine.trackerMissing('project')).toBeUndefined()
    expect(machine.unready('project')).toEqual([])
    await Promise.all([machine.close(), hub.close()])
  })

  it('follows a change on the hub without a restart: a new install replaces the old one, a package the hub lacks goes', async () => {
    const { packages: hub, deps, plugin } = fixture()
    await hub.install('tools@example')
    const machine = machineOf(deps)
    machine.addServer('own', { command: 'own-server' })
    await settled(machine)
    machine.follow(hub.catalogFor(['project'], []))
    await settled(machine)
    plugin('2.0.0', 'all')
    await tick()
    await hub.update('tools@example')
    machine.follow(hub.catalogFor(['project'], []))
    await settled(machine)
    const theirs = loadPackages(deps.file)!.packages['tools@example']!.installs.map((each) => each.id)
    const mine = loadPackages(fileOf('machine'))!
    expect(mine.packages['tools@example']!.installs.map((each) => each.id)).toEqual(theirs)
    expect(mine.packages.own).toBeUndefined()
    hub.choose('project', 'tools@example', 'off')
    machine.follow(hub.catalogFor(['project'], []))
    expect(machine.reach('project').servers).toEqual([])
    expect(machine.trackerMissing('project')).toBe('tools')
    await Promise.all([machine.close(), hub.close()])
  })

  it("pins a server at the hub's version, and neither installs nor carries the settings of one the hub runs", async () => {
    const { packages: hub, deps, plugin } = fixture()
    plugin('1.0.0', 'all', npx('1.0.0'))
    await hub.install('tools@example')
    hub.setSetting('tools@example', 'MODE', 'slow')
    plugin('1.1.0', 'all', npx('1.1.0'))
    const id = loadPackages(deps.file)!.packages['tools@example']!.installs[0]!.id
    vi.mocked(installPinned).mockClear()
    const machine = machineOf(deps)
    machine.follow(hub.catalogFor(['project'], []))
    await settled(machine)
    expect(vi.mocked(installPinned)).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ name: 'example-mcp' }), '1.0.0', join(fixtureDir(), 'machine', 'packages', 'tools@example', id, 'servers', 'tools'), false)
    expect(loadPackages(fileOf('machine'))!.packages['tools@example']!.settings).toEqual({ MODE: 'slow' })

    vi.mocked(installPinned).mockClear()
    const onHub = hub.catalogFor(['project'], [routeOf('project', 'tools@example', id, 'tools')])
    expect(onHub.packages['tools@example']!.settings).toEqual({})
    const other = new Packages({ ...deps, hub: false, hubServers: () => [routeOf('project', 'tools@example', id, 'tools')], file: fileOf('other'), cache: join(fixtureDir(), 'other', 'packages') })
    other.follow(onHub)
    await settled(other)
    expect(vi.mocked(installPinned)).not.toHaveBeenCalled()
    expect(loadPackages(fileOf('other'))!.packages['tools@example']!.installs.map((each) => each.id)).toEqual([id])
    await Promise.all([machine.close(), other.close(), hub.close()])
  })

  it('installs a package its project has off too, so a chat that turns it on gets it as on the own machine (BTN-1741)', async () => {
    const { packages: hub, deps } = fixture()
    await hub.install('tools@example')
    hub.choose('project', 'tools@example', 'off')
    const machine = machineOf(deps)
    machine.follow(hub.catalogFor(['project'], []))
    for (let waited = 0; !machine.view().packages.some((each) => each.name === 'tools@example' && each.installed); waited += 10) {
      if (waited > 3_000) throw new Error('not installed')
      await new Promise((done) => setTimeout(done, 10))
    }
    expect(machine.chatStartOf('project', 'chat-1', 'claude').plugins).toEqual([])
    expect(machine.chatStartOf('project', 'chat-1', 'claude', { 'tools@example': true }).plugins?.map((each) => each.package)).toEqual(['tools@example'])
    expect(machine.unready('project')).toEqual([])
    expect(machine.reach('project').servers).toEqual([])
    await Promise.all([machine.close(), hub.close()])
  })
})
