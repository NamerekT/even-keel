import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { killTree } from '../agent/process.js'
import { readBuild, unfinishedBuild } from '../updates/build.js'
import { headOf } from '../updates/checkout.js'
import type { ServiceControl } from '../updates/control.js'
import { HubFollower } from '../updates/follow.js'
import type { UpdateRecord } from '../updates/model.js'
import { runPlan, type UpdatePlan } from '../updates/runner.js'
import { scaled } from '../../test/slow-runner.js'

// BTN-2439: the Windows session ended in the middle of a machine's update; the next start ran the new sources beside the
// old `dist/` and nothing told of it. Here the update process is killed for real and the next start finishes its work.
const TSX = import.meta.resolve('tsx')
let root: string
let killed: number | undefined
const git = (...args: string[]) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], { cwd: root, encoding: 'utf8' }).trim()
const read = (name: string) => readFileSync(join(root, name), 'utf8')
const lines = (name: string) => (existsSync(join(root, name)) ? read(name).trim().split('\n') : [])

function commit(files: Record<string, string>): string {
  for (const [name, text] of Object.entries(files)) writeFileSync(join(root, name), text)
  git('add', ...Object.keys(files))
  git('commit', '-qm', Object.values(files)[0]!)
  return git('rev-parse', 'HEAD')
}

/** Waits at the point `name` while its `hold-<name>` file is there, having told of it in `events`. */
const held = (name: string) => {
  const folder = JSON.stringify(root)
  return `const fs = require('node:fs'), at = require('node:path').join(${folder}, 'hold-${name}');`
    + `if (fs.existsSync(at)) { fs.appendFileSync(require('node:path').join(${folder}, 'events'), 'held ${name}\\n'); setInterval(() => {}, 1000) }`
}

const manifest = (version: string) => {
  const mark = `node --import ${TSX} ${JSON.stringify(resolve('scripts/build-mark.ts').replaceAll('\\', '/'))}`
  // The install runs in a folder of its own, without the checkout's files.
  const install = `node ${JSON.stringify(join(root, 'install.cjs').replaceAll('\\', '/'))}`
  return JSON.stringify({ name: 'fixture', version, scripts: { 'build:machine': `node before.cjs && ${mark} begin && node build.cjs && ${mark} end`, postinstall: install } })
}
const lock = (version: string) => JSON.stringify({ name: 'fixture', version, lockfileVersion: 3, requires: true, packages: { '': { name: 'fixture', version, hasInstallScript: true } } })

const say = (name: string, more = '') => [process.execPath, '-e', `require('node:fs').appendFileSync(${JSON.stringify(join(root, 'events'))}, '${name}\\n');${more}`]
function control(): ServiceControl {
  const contact = `require('node:fs').writeFileSync(${JSON.stringify(join(root, 'machine-link.json'))}, JSON.stringify({ contactAt: Date.now() }))`
  return { kind: 'systemd', name: 'even-keel.service', stop: say('stop'), start: say('start', contact) }
}

/** The machine's follower as its service starts it; `runs` — the update processes it launched. */
function started() {
  const runs: Array<Promise<UpdateRecord>> = []
  const follower = new HubFollower({
    root, home: root, stateDir: root, source: 'git', current: '1.0.0', control: async () => control(),
    launch: (plan) => void runs.push(runPlan({ ...plan, answerMs: 5_000, steadyMs: 1 })), log: () => {},
  })
  return { follower, runs }
}

/** Runs the update to `to` in a process of its own and kills it with everything it started once it is held at `point`. */
async function cutAt(point: string, from: string, to: string): Promise<void> {
  writeFileSync(join(root, `hold-${point}`), '')
  const plan: UpdatePlan = {
    mode: 'follow', root, home: root, install: null, target: { version: '1.0.0', tag: to },
    from: { commit: from, version: '1.0.0', branch: 'dev', tag: null, storage: null },
    service: control(), state: '', startedAt: null, settleMs: 0, answerMs: 5_000, steadyMs: 1,
    log: join(root, 'update.log'), result: join(root, 'logs', 'update.json'), machine: { contact: join(root, 'machine-link.json') },
  }
  writeFileSync(join(root, 'update.plan'), JSON.stringify(plan))
  const child = spawn(process.execPath, ['--import', TSX, resolve('src/updates/run.ts'), join(root, 'update.plan')], { stdio: 'ignore', windowsHide: true, detached: process.platform !== 'win32' })
  killed = child.pid
  const gone = new Promise<void>((done) => child.once('exit', () => done()))
  await expect.poll(() => lines('events'), { timeout: scaled(30_000), interval: 50 }).toContain(`held ${point}`)
  await killTree(child.pid!, 'SIGKILL')
  await gone
  killed = undefined
  rmSync(join(root, `hold-${point}`))
  rmSync(join(root, 'events'))
  expect(git('rev-parse', 'HEAD')).toBe(to)
  expect(existsSync(plan.result)).toBe(false)
}

/** The next start: it sees the cut build and finishes it through the update process. */
async function startAgain(to: string): Promise<void> {
  expect(unfinishedBuild(readBuild(root), await headOf(root))).toBe(true)
  const { follower, runs } = started()
  await follower.finish(to)
  expect(follower.unfinished).toBe(true)
  expect(runs).toHaveLength(1)
  expect(await runs[0]).toMatchObject({ failed: null, to: { tag: to } })
  expect(readBuild(root)).toEqual({ commit: to, whole: true })
  expect(unfinishedBuild(readBuild(root), await headOf(root))).toBe(false)
  expect([read('dist/first'), read('dist/second')]).toEqual(['hub', 'hub'])
}

let running: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'cut-update-'))
  git('init', '-qb', 'dev')
  git('config', 'user.name', 'Example')
  git('config', 'user.email', 'test@example.com')
  running = commit({
    marker: 'running',
    '.gitignore': 'node_modules/\ndist/\nevents\nhold-*\nupdate.*\nlogs/\nmachine-link.json\n.update-install/\n',
    'package.json': manifest('1.0.0'), 'package-lock.json': lock('1.0.0'),
    'before.cjs': held('before'),
    'install.cjs': held('install'),
    'build.cjs': "const fs = require('node:fs'); fs.appendFileSync('events', 'build\\n'); fs.mkdirSync('dist', { recursive: true });"
      + "fs.copyFileSync('marker', 'dist/first'); require('./middle.cjs')(() => fs.copyFileSync('marker', 'dist/second'))",
    'middle.cjs': `module.exports = (rest) => { if (require('node:fs').existsSync('hold-middle')) { ${held('middle')} } else rest() }`,
  })
  // The build the machine runs on, and `node_modules` installed after the lock.
  const earlier = new Date(Date.now() - 60_000)
  utimesSync(join(root, 'package-lock.json'), earlier, earlier)
  mkdirSync(join(root, 'node_modules', 'tsx'), { recursive: true })
  writeFileSync(join(root, 'node_modules', '.package-lock.json'), '{}')
  writeFileSync(join(root, 'node_modules', 'tsx', 'kept'), '')
  execFileSync(process.execPath, ['--import', TSX, resolve('scripts/build-mark.ts'), 'begin'], { cwd: root })
  for (const name of ['first', 'second']) writeFileSync(join(root, 'dist', name), 'running')
  execFileSync(process.execPath, ['--import', TSX, resolve('scripts/build-mark.ts'), 'end'], { cwd: root })
})

afterEach(async () => {
  if (killed !== undefined) await killTree(killed, 'SIGKILL').catch(() => {})
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

/** The hub's commit, known to the machine's checkout, which stays on its own. */
function hubCommit(files: Record<string, string>): string {
  const hub = commit(files)
  git('branch', '-q', 'hub', hub)
  git('reset', '-q', '--hard', running)
  const earlier = new Date(Date.now() - 60_000)
  utimesSync(join(root, 'package-lock.json'), earlier, earlier)
  return hub
}

it('finishes an update killed after its checkout: the code is new, the build whole but old', async () => {
  const hub = hubCommit({ marker: 'hub' })
  await cutAt('before', running, hub)
  expect(readBuild(root)).toEqual({ commit: running, whole: true })
  await startAgain(hub)
  expect(lines('events')).toEqual(['build', 'stop', 'start'])
}, scaled(90_000))

it('finishes an update killed in the middle of its build, which left files of two commits', async () => {
  const hub = hubCommit({ marker: 'hub' })
  await cutAt('middle', running, hub)
  expect([read('dist/first'), read('dist/second')]).toEqual(['hub', 'running'])
  expect(readBuild(root)).toEqual({ commit: hub, whole: false })
  await startAgain(hub)
}, scaled(90_000))

it('keeps the packages whole when killed in the middle of the install: without tsx the service would never start again', async () => {
  const hub = hubCommit({ marker: 'hub', 'package.json': manifest('1.0.1'), 'package-lock.json': lock('1.0.1') })
  await cutAt('install', running, hub)
  expect(existsSync(join(root, 'node_modules', 'tsx', 'kept'))).toBe(true)
  await startAgain(hub)
  expect(lines('events')).toEqual(['stop', 'build', 'start'])
  expect(existsSync(join(root, 'node_modules', 'tsx', 'kept'))).toBe(false)
  expect(existsSync(join(root, '.update-install'))).toBe(false)
}, scaled(90_000))
