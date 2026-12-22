import { createServer, type Server } from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import { fail, notice, noticeOf } from '../notice/notice.js'
import { bringsServer, Probes, projectPackages, type CheckInput } from './check.js'
import { heldPackages } from './held.js'
import type { PackageInstall, PackagesFile } from './model.js'

const install = (servers: string[], extras = false): PackageInstall => ({
  id: 'i1',
  version: '1.0.0',
  at: '2026-10-17T10:00:00.000Z',
  servers: Object.fromEntries(servers.map((server) => [server, { entry: { command: 'node', args: [server] }, npm: null }])),
  extras,
})

const file = (): PackagesFile => ({
  packages: {
    'huly@even-keel': { kind: 'plugin', plugin: { name: 'huly', marketplace: 'even-keel' }, default: true, settings: { TOOLSETS: 'all' }, installs: [install(['huly'], true)] },
    db: { kind: 'mcp', server: { command: 'db' }, default: false, settings: {}, installs: [] },
  },
  projects: {},
  pins: {},
})

const input = (over: Partial<CheckInput> = {}): CheckInput => ({
  file: file(),
  project: 'p-1',
  agent: 'claude',
  installing: new Set(),
  errors: new Map(),
  keys: () => ({ values: {}, env: {}, missing: [], names: [] }),
  probe: () => true,
  ...over,
})

describe('projectPackages', () => {
  it('lets a project whose set is installed, keyed and answering run', () => {
    const view = projectPackages(input())
    expect(view.blocked).toBe(false)
    expect(view.cells['huly@even-keel']).toEqual({ choice: null, enabled: true, own: {}, problems: [] })
    expect(view.cells.db).toMatchObject({ enabled: false, problems: [] })
  })

  it('holds the chain on a package of the set that is not installed, and tells an install that failed', () => {
    const own = file()
    own.projects['p-1'] = { on: ['db'], off: [], settings: {} }
    expect(projectPackages(input({ file: own })).cells.db).toMatchObject({ choice: 'on', problems: [{ kind: 'notInstalled' }] })
    expect(projectPackages(input({ file: own, installing: new Set(['db']) })).cells.db!.problems).toEqual([{ kind: 'installing' }])
    const error = noticeOf(fail('packages.npmFailed', { spec: 'db@1' }))
    const failed = projectPackages(input({ file: own, errors: new Map([['db', error]]) }))
    expect(failed.cells.db!.problems).toEqual([{ kind: 'installFailed', notice: error }])
    expect(failed.blocked).toBe(true)
  })

  it('names the variables a server lacks and holds the chain', () => {
    const view = projectPackages(input({ keys: () => ({ values: {}, env: {}, missing: ['HULY_TOKEN'], names: ['HULY_TOKEN'] }) }))
    expect(view.cells['huly@even-keel']!.problems).toEqual([{ kind: 'noKey', variables: ['HULY_TOKEN'] }])
    expect(view.blocked).toBe(true)
  })

  it('holds the chain on a server that failed its probe, and on one not probed yet', () => {
    expect(projectPackages(input({ probe: () => false })).cells['huly@even-keel']!.problems).toEqual([{ kind: 'noResponse', servers: ['huly'] }])
    const unprobed = projectPackages(input({ probe: () => undefined }))
    expect(unprobed.cells['huly@even-keel']!.problems).toEqual([{ kind: 'probing' }])
    expect(unprobed.blocked).toBe(true)
  })

  it('wants the tracker server when brief is off', () => {
    expect(projectPackages(input({ tracker: { server: 'huly', required: true } })).problems).toEqual([])
    const own = file()
    own.projects['p-1'] = { on: [], off: ['huly@even-keel'], settings: {} }
    const view = projectPackages(input({ file: own, tracker: { server: 'huly', required: true } }))
    expect(view.problems).toEqual([{ kind: 'noTrackerMcp', server: 'huly' }])
    expect(view.cells['huly@even-keel']).toMatchObject({ choice: 'off', enabled: false })
    expect(view.blocked).toBe(true)
  })

  it('tells whether the set brings the tracker server whatever brief is, and holds nothing without brief off', () => {
    expect(projectPackages(input({ tracker: { server: 'huly', required: false } })).tracker).toEqual({ server: 'huly', brought: true })
    const own = file()
    own.projects['p-1'] = { on: [], off: ['huly@even-keel'], settings: {} }
    const view = projectPackages(input({ file: own, tracker: { server: 'huly', required: false } }))
    expect(view.tracker).toEqual({ server: 'huly', brought: false })
    expect(view.problems).toEqual([])
    expect(view.blocked).toBe(false)
    expect(projectPackages(input()).tracker).toBeNull()
  })

  it('takes the tasks server for the tracker server when it serves the tracker', () => {
    const own = file()
    own.packages['tasks@even-keel'] = { kind: 'plugin', plugin: { name: 'tasks', marketplace: 'even-keel' }, default: true, settings: {}, installs: [install(['tasks'])] }
    own.projects['p-1'] = { on: [], off: ['huly@even-keel'], settings: {} }
    const view = projectPackages(input({ file: own, tracker: { server: 'huly', required: true, also: 'tasks' } }))
    expect(view.problems).toEqual([])
    expect(view.tracker).toEqual({ server: 'huly', brought: true, through: 'tasks', also: 'tasks' })
    expect(view.blocked).toBe(false)
    own.projects['p-1'] = { on: [], off: ['huly@even-keel', 'tasks@even-keel'], settings: {} }
    expect(projectPackages(input({ file: own, tracker: { server: 'huly', required: true, also: 'tasks' } })).problems).toEqual([{ kind: 'noTrackerMcp', server: 'huly' }])
  })

  it('tells when both the tracker’s own server and the tasks server reach the sessions, without holding the chain', () => {
    const own = file()
    own.packages['tasks@even-keel'] = { kind: 'plugin', plugin: { name: 'tasks', marketplace: 'even-keel' }, default: true, settings: {}, installs: [install(['tasks'])] }
    own.projects['p-1'] = { on: [], off: [], settings: {} }
    const view = projectPackages(input({ file: own, tracker: { server: 'huly', required: true, also: 'tasks' } }))
    expect(view.tracker).toEqual({ server: 'huly', brought: true, also: 'tasks', both: true })
    expect(view.problems).toEqual([])
    expect(view.blocked).toBe(false)
  })

  it('tells whether an enabled package of the project brings a server', () => {
    expect(bringsServer(file(), 'p-1', 'huly')).toBe(true)
    expect(bringsServer(file(), 'p-1', 'linear')).toBe(false)
    const off = file()
    off.projects['p-1'] = { on: [], off: ['huly@even-keel'], settings: {} }
    expect(bringsServer(off, 'p-1', 'huly')).toBe(false)
    const removed = file()
    removed.packages['huly@even-keel']!.removed = true
    expect(bringsServer(removed, 'p-1', 'huly')).toBe(false)
  })

  it('notes a plugin with skills for an agent without plugins, and does not hold the chain for it', () => {
    const view = projectPackages(input({ agent: 'other' }))
    expect(view.cells['huly@even-keel']!.problems).toEqual([{ kind: 'unsupported', agent: 'other' }])
    expect(view.blocked).toBe(false)
  })

  it("notes for OpenCode that only the plugin's hooks stay out", () => {
    const view = projectPackages(input({ agent: 'opencode' }))
    expect(view.cells['huly@even-keel']!.problems).toEqual([{ kind: 'unsupported', agent: 'opencode', skills: true }])
    expect(view.blocked).toBe(false)
  })

  it('has no note for Codex, which reads the plugins too', () => {
    expect(projectPackages(input({ agent: 'codex' })).cells['huly@even-keel']!.problems).toEqual([])
  })

  it('asks for the browser only where its package is on, and notes what keeps it without holding the chain (BTN-2207)', () => {
    const own = file()
    const servers = { browser: { entry: { type: 'http', url: 'http://127.0.0.1:4748/browser' }, npm: null } }
    own.packages['browser@even-keel'] = { kind: 'plugin', plugin: { name: 'browser', marketplace: 'even-keel' }, default: false, settings: {}, installs: [{ ...install([]), servers }] }
    let asked = 0
    const why = notice('browser.installing', {})
    const check = (found: typeof why | undefined) => projectPackages(input({ file: own, browser: () => (asked++, found) }))
    expect(check(why).cells['browser@even-keel']!.problems).toEqual([])
    expect(asked).toBe(0)
    own.projects['p-1'] = { on: ['browser@even-keel'], off: [], settings: {} }
    const view = check(why)
    expect(view.cells['browser@even-keel']!.problems).toEqual([{ kind: 'browser', notice: why }])
    expect(view.cells['huly@even-keel']!.problems).toEqual([])
    expect(view.blocked).toBe(false)
    expect(heldPackages(view)).toEqual([])
    expect(check(undefined).cells['browser@even-keel']!.problems).toEqual([])
    expect(asked).toBe(2)
  })

  it('leaves removed packages out', () => {
    const own = file()
    own.packages.db!.removed = true
    expect(projectPackages(input({ file: own })).cells.db).toBeUndefined()
  })
})

describe('Probes', () => {
  let server: Server | undefined

  afterEach(async () => {
    server?.closeAllConnections()
    await new Promise((resolve) => (server === undefined ? resolve(undefined) : server.close(resolve)))
    server = undefined
  })

  it('asks a starting server again at once, not after the 30 s of a failure', async () => {
    let mode: 'hang' | 'ok' = 'hang'
    server = createServer((_req, res) => {
      if (mode === 'ok') res.writeHead(200, { 'content-type': 'application/json' }).end('{"jsonrpc":"2.0","id":0,"result":{}}')
    })
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/mcp`
    const probes = new Probes({ urlOf: () => url, now: () => 0, onChange: () => {}, timeoutMs: 50 })
    probes.result('p-1', 'huly', 'i1', 'huly')
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(probes.result('p-1', 'huly', 'i1', 'huly')).toBeUndefined()
    mode = 'ok'
    await expect.poll(() => probes.result('p-1', 'huly', 'i1', 'huly'), { timeout: 5_000, interval: 25 }).toBe(true)
  })

  it('counts a server silent until its first answer as starting, and silence after an answer as a failure', async () => {
    let mode: 'hang' | 'ok' | 'fail' = 'hang'
    server = createServer((_req, res) => {
      if (mode === 'ok') res.writeHead(200, { 'content-type': 'application/json' }).end('{"jsonrpc":"2.0","id":0,"result":{}}')
      else if (mode === 'fail') res.writeHead(502).end()
    })
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/mcp`
    let now = 0
    const probes = new Probes({ urlOf: () => url, now: () => now, onChange: () => {}, timeoutMs: 50 })
    const result = () => probes.result('p-1', 'huly', 'i1', 'huly')
    const settle = async () => {
      result()
      await new Promise((resolve) => setTimeout(resolve, 250))
      return result()
    }
    // On a loaded runner a probe may time out before its connection opens: polling asks again until the answer lands.
    const reaches = (value: boolean | undefined) => expect.poll(result, { timeout: 5_000, interval: 25 }).toBe(value)
    expect(await settle()).toBeUndefined()
    now += 31_000
    mode = 'ok'
    await reaches(true)
    now += 6 * 60_000
    mode = 'hang'
    await reaches(undefined)
    now += 31_000
    await reaches(false)
    probes.forget('huly')
    expect(await settle()).toBeUndefined()
    now += 31_000
    mode = 'fail'
    await reaches(false)
  })

  it.each(['fail', 'hang'] as const)('counts a server that answered as failing only on its second miss in a row (BTN-1248): %s', async (miss) => {
    let mode: 'ok' | 'fail' | 'hang' = 'ok'
    let asked = 0
    server = createServer((_req, res) => {
      asked++
      if (mode === 'ok') res.writeHead(200, { 'content-type': 'application/json' }).end('{"jsonrpc":"2.0","id":0,"result":{}}')
      else if (mode === 'fail') res.writeHead(502).end()
    })
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/mcp`
    let now = 0
    const probes = new Probes({ urlOf: () => url, now: () => now, onChange: () => {}, timeoutMs: 50 })
    const result = () => probes.result('p-1', 'huly', 'i1', 'huly')
    const reaches = (value: boolean | undefined) => expect.poll(result, { timeout: 5_000, interval: 25 }).toBe(value)
    // Not asked again while the clock stands: the first miss waits the 30 s of a failure, not asked at once.
    const holds = async (value: boolean | undefined) => {
      const before = asked
      await new Promise((resolve) => setTimeout(resolve, 200))
      expect(result()).toBe(value)
      expect(asked).toBe(before)
    }
    await reaches(true)
    now += 6 * 60_000
    mode = miss
    await reaches(undefined)
    await holds(undefined)
    now += 31_000
    mode = 'ok'
    await reaches(true)
    now += 6 * 60_000
    mode = miss
    await reaches(undefined)
    await holds(undefined)
    now += 31_000
    await reaches(false)
    await holds(false)
  })

  it('asks nothing while the gateway has no address, and asks at once when it gets one (BTN-1225)', async () => {
    let asked = 0
    server = createServer((_req, res) => {
      asked++
      res.writeHead(200, { 'content-type': 'application/json' }).end('{"jsonrpc":"2.0","id":0,"result":{}}')
    })
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
    let url: string | undefined
    const probes = new Probes({ urlOf: () => url, now: () => 0, onChange: () => {}, timeoutMs: 1_000 })
    const result = () => probes.result('p-1', 'huly', 'i1', 'huly')
    expect(result()).toBeUndefined()
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(result()).toBeUndefined()
    expect(asked).toBe(0)
    url = `http://127.0.0.1:${(server.address() as { port: number }).port}/mcp`
    await expect.poll(result, { timeout: 5_000, interval: 25 }).toBe(true)
    expect(asked).toBe(1)
  })

  it('asks a failing server again less and less often, at once after a retry (BTN-589)', async () => {
    let asked = 0
    server = createServer((_req, res) => {
      asked++
      res.writeHead(502).end()
    })
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/mcp`
    let now = 0
    const probes = new Probes({ urlOf: () => url, now: () => now, onChange: () => {}, timeoutMs: 10_000 })
    const result = () => probes.result('p-1', 'huly', 'i1', 'huly')
    // The clock moves only once the probe has its result: one recorded after the move would restart the wait.
    const asks = async (count: number) => {
      await expect.poll(() => (result(), asked), { timeout: 5_000, interval: 25 }).toBe(count)
      await probes.settled()
      expect(result()).toBe(false)
      await probes.settled()
      expect(asked).toBe(count)
    }
    await asks(1)
    now += 31_000
    await asks(2)
    now += 31_000
    await asks(2)
    now += 30_000
    await asks(3)
    now += 61_000
    await asks(3)
    probes.retry()
    await asks(4)
    now += 31_000
    await asks(5)
  })

  it('lifts the block of a waiting chain without a restart once a server that failed for an hour answers (BTN-1518)', async () => {
    let mode: 'refused' | 'ok' = 'refused'
    let asked = 0
    server = createServer((_req, res) => {
      asked++
      if (mode === 'ok') res.writeHead(200, { 'content-type': 'application/json' }).end('{"jsonrpc":"2.0","id":0,"result":{}}')
      // The hub refuses a machine outside the project's pool; late, as on a loaded machine (BTN-1985).
      else setTimeout(() => res.writeHead(403).end(), 50)
    })
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/mcp`
    let now = 0
    let waited = false
    const probes = new Probes({ urlOf: () => url, now: () => now, onChange: () => {}, waited: () => waited, timeoutMs: 10_000 })
    const blocked = () => projectPackages(input({ probe: (name, id, server) => probes.result('p-1', name, id, server) })).blocked
    const result = () => probes.result('p-1', 'huly@even-keel', 'i1', 'huly')
    // Out of the pool for long: the failures in a row reach the hour's wait.
    // The clock moves only once the probe has its result: one recorded after the move would restart the wait.
    for (const step of [0, 31_000, 61_000, 2 * 60_000 + 1_000, 5 * 60_000 + 1_000, 15 * 60_000 + 1_000, 30 * 60_000 + 1_000, 60 * 60_000 + 1_000]) {
      now += step
      const before = asked
      await expect.poll(() => (result(), asked), { timeout: 5_000, interval: 25 }).toBe(before + 1)
      await probes.settled()
      expect(result()).toBe(false)
    }
    expect(blocked()).toBe(true)
    mode = 'ok'
    now += 61_000
    result()
    await probes.settled()
    expect(asked).toBe(8)
    // The project's chain runs and waits on the server: it is asked within a minute, however long it failed.
    waited = true
    await expect.poll(blocked, { timeout: 5_000, interval: 25 }).toBe(false)
    expect(asked).toBe(9)
  }, 30_000)
})
