import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { npm, runPlan, type UpdatePlan } from '../updates/runner.js'
import { scaled } from '../../test/slow-runner.js'

// A rebuild over a lock that `npm install` would rewrite (BTN-2674): it must leave the checkout clean, or every later
// rebuild is refused. The packages are a local tarball and one of another system, so npm needs no network.

let base: string
let root: string
let tarball: string
const git = (...args: string[]) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], { cwd: root, encoding: 'utf8' }).trim()

/** `package.json` and a lock that lists the foreign package twice, with `dep` or without. */
function manifests(withDep: boolean): void {
  const foreign = { foreign: '1.0.0' }
  const dep = withDep ? { dep: `file:${tarball}` } : {}
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'fixture', version: '1.0.0', scripts: { build: 'node build.cjs' }, dependencies: dep, optionalDependencies: foreign }))
  const packages = {
    '': { name: 'fixture', version: '1.0.0', dependencies: { ...dep, ...foreign }, optionalDependencies: foreign },
    ...(withDep && { 'node_modules/dep': { version: '1.0.0', resolved: `file:${tarball}` } }),
    'node_modules/foreign': { version: '1.0.0', resolved: 'https://registry.invalid/foreign-1.0.0.tgz', integrity: 'sha512-AAAA', optional: true, os: ['aix'] },
  }
  writeFileSync(join(root, 'package-lock.json'), JSON.stringify({ name: 'fixture', version: '1.0.0', lockfileVersion: 3, requires: true, packages }))
}

function commit(marker: string, withDep: boolean): string {
  writeFileSync(join(root, 'marker'), marker)
  manifests(withDep)
  git('add', 'marker', 'package.json', 'package-lock.json')
  git('commit', '-qm', marker)
  return git('rev-parse', 'HEAD')
}

function planOf(target: string, from: string, install: UpdatePlan['install']): UpdatePlan {
  return {
    mode: 'rebuild', root, home: root, install, target: { version: '1.0.0', tag: target },
    from: { commit: from, version: '1.0.0', branch: 'dev', tag: null, storage: null },
    service: { start: [process.execPath, '-e', ''], stop: [process.execPath, '-e', ''] },
    state: 'http://localhost/api/state', startedAt: 'before', settleMs: 0, answerMs: 1000, steadyMs: 1,
    log: join(base, 'update.log'), result: join(base, 'update.json'),
  }
}

const dirty = () => git('status', '--porcelain', '--untracked-files=no')
const installed = () => existsSync(join(root, 'node_modules', 'dep', 'package.json'))

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'hub-rebuild-lock-'))
  root = join(base, 'repo')
  const dep = join(base, 'dep')
  mkdirSync(root)
  mkdirSync(dep)
  writeFileSync(join(dep, 'package.json'), JSON.stringify({ name: 'dep', version: '1.0.0' }))
  const [command, ...args] = npm('pack', '--pack-destination', base)
  execFileSync(command!, args, { cwd: dep, stdio: 'ignore', shell: process.platform === 'win32' && command === 'npm' })
  tarball = join(base, 'dep-1.0.0.tgz').replaceAll('\\', '/')
  git('init', '-qb', 'dev')
  git('config', 'user.name', 'Example')
  git('config', 'user.email', 'test@example.com')
  writeFileSync(join(root, 'build.cjs'), "require('node:fs').copyFileSync('marker', 'built'); require('../hook.cjs')")
  writeFileSync(join(base, 'hook.cjs'), '')
  git('add', 'build.cjs')
  vi.stubEnv('npm_config_offline', 'true')
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
    Response.json({ startedAt: readFileSync(join(root, 'built'), 'utf8'), updates: { current: '1.0.0' }, hubCommit: git('rev-parse', 'HEAD') }))
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  rmSync(base, { recursive: true, force: true })
})

/** `node_modules` installed before the lock last changed. */
function installedEarlier(): void {
  mkdirSync(join(root, 'node_modules'))
  const marker = join(root, 'node_modules', '.package-lock.json')
  writeFileSync(marker, '{}')
  utimesSync(marker, new Date(0), new Date(0))
}

describe('a rebuild whose lock npm install would rewrite', () => {
  it('installs the packages, leaves the checkout clean and lets the next rebuild through', async () => {
    const running = commit('running', false)
    const green = commit('green', true)
    installedEarlier()
    expect(await runPlan(planOf(green, running, 'ci'))).toMatchObject({ failed: null, rollback: null })
    expect(installed()).toBe(true)
    expect(dirty()).toBe('')

    const next = commit('next', true)
    expect(await runPlan({ ...planOf(next, green, 'ci'), startedAt: 'green' })).toMatchObject({ failed: null, rollback: null })
    expect(readFileSync(join(root, 'built'), 'utf8')).toBe('next')
  }, scaled(120_000))

  it('keeps the checkout clean when a chain moves it on to new packages during the build', async () => {
    const running = commit('running', false)
    const green = commit('green', false)
    installedEarlier()
    // The merge the build plays once: what `commit('onward', true)` would write, prepared beforehand on a side branch.
    git('checkout', '-qb', 'task')
    const onward = commit('onward', true)
    git('checkout', '-q', 'dev')
    writeFileSync(join(base, 'hook.cjs'), [
      "const { execFileSync } = require('node:child_process')",
      "const fs = require('node:fs')",
      "const { armed, root } = require('./hook.json')",
      'if (fs.existsSync(armed)) {',
      '  fs.rmSync(armed)',
      "  execFileSync('git', ['-c', 'core.hooksPath=/dev/null', 'merge', '-q', '--ff-only', 'task'], { cwd: root })",
      '}',
    ].join('\n'))
    writeFileSync(join(base, 'hook.json'), JSON.stringify({ armed: join(base, 'armed'), root }))
    writeFileSync(join(base, 'armed'), '')

    expect(await runPlan(planOf(green, running, 'ci'))).toMatchObject({ failed: null, rollback: null, to: { tag: onward } })
    expect(installed()).toBe(true)
    expect(dirty()).toBe('')
  }, scaled(120_000))
})
