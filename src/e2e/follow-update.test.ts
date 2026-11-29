import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { HookReceiver } from '../machine/hook-receiver.js'
import { warmAheadOfStop } from '../service/machine-process.js'
import { KeepWarm, type WarmFacts } from '../sessions/keepwarm.js'
import { runPlan, type UpdatePlan } from '../updates/runner.js'
import { scaled } from '../../test/slow-runner.js'

// BTN-1823: a machine following its hub built with its service down for ~45 s, past the ~18 s a session's CLI waits
// for a bridged MCP server, so every long session on the machine lost Playwright at each merge on the hub.
let root: string
const git = (...args: string[]) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], { cwd: root, encoding: 'utf8' }).trim()
const events = () => readFileSync(join(root, 'events'), 'utf8').trim().split('\n')
const event = (name: string) => [process.execPath, '-e', `require('node:fs').appendFileSync(${JSON.stringify(join(root, 'events'))}, '${name}\\n')`]

function commit(files: Record<string, string>): string {
  for (const [name, text] of Object.entries(files)) writeFileSync(join(root, name), text)
  git('add', ...Object.keys(files))
  git('commit', '-qm', Object.values(files)[0]!)
  return git('rev-parse', 'HEAD')
}

function planTo(from: string, to: string): UpdatePlan {
  const contact = join(root, 'machine-link.json')
  const start = `require('node:fs').appendFileSync(${JSON.stringify(join(root, 'events'))}, 'start\\n');`
    + `require('node:fs').writeFileSync(${JSON.stringify(contact)}, JSON.stringify({ contactAt: Date.now() }))`
  return {
    mode: 'follow', root, home: root, install: null, target: { version: '1.0.0', tag: to },
    from: { commit: from, version: '1.0.0', branch: 'dev', tag: null, storage: null },
    service: { stop: event('stop'), start: [process.execPath, '-e', start] },
    state: '', startedAt: null, settleMs: 0, answerMs: 5_000, steadyMs: 1,
    log: join(root, 'update.log'), result: join(root, 'update.json'), machine: { contact },
  }
}

const lock = (version: string) => JSON.stringify({ name: 'fixture', version, lockfileVersion: 3, packages: { '': { name: 'fixture', version } } })

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'machine-follow-'))
  git('init', '-qb', 'dev')
  git('config', 'user.name', 'Example')
  git('config', 'user.email', 'test@example.com')
  writeFileSync(join(root, '.gitignore'), 'node_modules/\nevents\nbuilt\nupdate.*\nmachine-link.json\n')
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'fixture', version: '1.0.0', scripts: { 'build:machine': 'node build.cjs' } }))
  writeFileSync(join(root, 'build.cjs'), "const fs = require('node:fs'); fs.copyFileSync('marker', 'built'); fs.appendFileSync('events', 'build\\n')")
  git('add', '.gitignore', 'package.json', 'build.cjs')
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

/** `node_modules` installed after the lock the checkout has now; a checkout that changes the lock writes it later. */
function installed(): void {
  const earlier = new Date(Date.now() - 60_000)
  utimesSync(join(root, 'package-lock.json'), earlier, earlier)
  mkdirSync(join(root, 'node_modules'), { recursive: true })
  writeFileSync(join(root, 'node_modules', '.package-lock.json'), '{}')
}

it('builds the hub’s commit before the stop when the lock did not change, so the service is down only for the restart', async () => {
  const running = commit({ marker: 'running', 'package-lock.json': lock('1.0.0') })
  const hub = commit({ marker: 'hub' })
  git('branch', '-q', 'hub', hub)
  git('reset', '-q', '--hard', running)
  installed()
  const record = await runPlan(planTo(running, hub))
  expect(record).toMatchObject({ failed: null, rollback: null })
  expect(events()).toEqual(['build', 'stop', 'start'])
  expect(readFileSync(join(root, 'built'), 'utf8')).toBe('hub')
  expect(git('rev-parse', 'HEAD')).toBe(hub)
  expect(readFileSync(join(root, 'update.log'), 'utf8')).toMatch(/package-lock\.json did not change, nothing to install/)
}, scaled(60_000))

it('installs and builds with the service stopped when the lock changed: npm would hit the running service’s binaries', async () => {
  const running = commit({ marker: 'running', 'package-lock.json': lock('1.0.0') })
  const hub = commit({ marker: 'hub', 'package-lock.json': lock('1.0.1') })
  git('branch', '-q', 'hub', hub)
  git('reset', '-q', '--hard', running)
  installed()
  const record = await runPlan(planTo(running, hub))
  expect(record).toMatchObject({ failed: null, rollback: null })
  expect(events()).toEqual(['stop', 'build', 'start'])
  const log = readFileSync(join(root, 'update.log'), 'utf8')
  expect(log).toMatch(/the build waits for the stop and the install/)
  expect(log).toMatch(/ ci --no-audit --no-fund/)
}, scaled(60_000))

it('puts the code back without a stop when the build before the stop fails', async () => {
  const running = commit({ marker: 'running', 'package-lock.json': lock('1.0.0') })
  const hub = commit({ marker: 'hub', 'build.cjs': "process.exit(1)" })
  git('branch', '-q', 'hub', hub)
  git('reset', '-q', '--hard', running)
  installed()
  const record = await runPlan(planTo(running, hub))
  expect(record).toMatchObject({ failed: { step: 'build' }, rollback: { failed: null } })
  expect(events()).toEqual(['build'])
  expect(git('rev-parse', 'HEAD')).toBe(running)
  expect(git('branch', '--show-current')).toBe('dev')
  expect(readFileSync(join(root, 'built'), 'utf8')).toBe('running')
}, scaled(60_000))

// BTN-1888: the machine's update process asks the machine's own keep-warm ahead of the stop, as the hub's asks the hub's.
it('pings the machine’s cache that would go cold under the restart and sends its record to the hub before the stop', async () => {
  const running = commit({ marker: 'running', 'package-lock.json': lock('1.0.0') })
  const hub = commit({ marker: 'hub' })
  git('branch', '-q', 'hub', hub)
  git('reset', '-q', '--hard', running)
  installed()
  const note = (name: string) => writeFileSync(join(root, 'events'), `${name}\n`, { flag: 'a' })
  const session: WarmFacts = {
    task: 'ABC-1', sessionId: 'session-1', busy: false, onTool: false, ended: false, held: false, limited: false,
    cache: { ttl: '5m', until: new Date(Date.now() + 60_000).toISOString() },
  }
  const keepWarm = new KeepWarm({
    hours: () => 2,
    sessions: () => [session],
    ping: async () => {
      note('ping')
      return { model: null, tokens: { input: 2, output: 1, cacheRead: 30_000, cacheWrite: 0 }, cost: null, durationMs: 1 }
    },
    now: () => new Date(),
    log: () => {},
  })
  const logs: string[] = []
  const ahead = warmAheadOfStop({
    keepWarm: () => keepWarm,
    settled: async () => note('settled'),
    flushed: async () => note('flushed'),
    log: (line) => logs.push(line),
  })
  const receiver = new HookReceiver({ forward: async () => undefined, account: () => null, warmAhead: ahead, log: () => {} })
  const { port } = await receiver.start(0)
  try {
    const plan = planTo(running, hub)
    const record = await runPlan({ ...plan, machine: { ...plan.machine!, warm: `http://127.0.0.1:${port}/api/updates/warm` } })
    expect(record).toMatchObject({ failed: null, rollback: null })
  } finally {
    await receiver.close()
  }
  expect(events()).toEqual(['build', 'ping', 'settled', 'flushed', 'stop', 'start'])
  expect(logs).toEqual(['updates: ahead of the stop keep-warm pinged 1 session(s) whose cache would go cold within 240 s'])
  expect(readFileSync(join(root, 'update.log'), 'utf8')).toContain('keep-warm pinged the caches that would go cold within 240 s')
}, scaled(60_000))
