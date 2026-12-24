import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_PROTECTION, PROTECTION_GROUPS } from '../sessions/protection.js'
import { sessionConfig } from './cli.js'
import { missingPlugins, pluginFolders, type PluginEntry } from './plugins.js'

let root: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ek-opencode2-'))
})
afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

const plugin = (dir: string, name: string) => ({ dir, name, marketplace: `ek-${name}`, marketplaceFile: '', servers: [] })

function packageWith(name: string, files: Record<string, string>) {
  const dir = join(root, name)
  mkdirSync(dir)
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(join(dir, file, '..'), { recursive: true })
    writeFileSync(join(dir, file), text)
  }
  return plugin(dir, name)
}

describe("the packages' plugins for OpenCode 2", () => {
  it('are the opencode2 folders, with the load mark of the ones that write it', () => {
    const marking = packageWith('marking', { 'opencode2/index.js': '', 'opencode2/package.json': '{ "evenKeel": { "loadMark": true } }', 'opencode/old.mjs': '' })
    const silent = packageWith('silent', { 'opencode2/index.js': '', 'opencode2/package.json': '{ "name": "silent" }' })
    const broken = packageWith('broken', { 'opencode2/index.js': '', 'opencode2/package.json': '{' })
    const skillsOnly = packageWith('skills-only', { 'skills/a/SKILL.md': '' })
    const folder = (name: string) => pathToFileURL(join(root, name, 'opencode2')).href
    expect(pluginFolders({ plugins: [marking, silent, broken, skillsOnly] }, '/marks')).toEqual({
      entries: [[folder('marking'), { loaded: join('/marks', 'marking') }], folder('silent'), folder('broken')],
      outdated: [],
    })
    expect(pluginFolders({}, '/marks')).toEqual({ entries: [], outdated: [] })
  })

  it('names a package that brings only scripts of 1.x', () => {
    const old = packageWith('old', { 'opencode/old.mjs': '' })
    const notes = packageWith('notes', { 'opencode/README.md': '' })
    expect(pluginFolders({ plugins: [old, notes] }, '/marks')).toEqual({ entries: [], outdated: ['old'] })
  })

  it("are in every package of Even Keel's own with scripts for 1.x, and each writes its mark", () => {
    const own = ['agent-bridge', 'huly', 'tasks'].map((name) => plugin(resolve('plugins', name), name))
    const { entries, outdated } = pluginFolders({ plugins: own }, '/marks')
    expect(outdated).toEqual([])
    expect(entries.map((entry) => typeof entry !== 'string' && entry[1].loaded)).toEqual(own.map(({ name }) => join('/marks', name)))
  })
})

describe("the session's config for OpenCode 2", () => {
  const pluginsOf = (config: string) => (JSON.parse(config) as { plugin: [string, Record<string, unknown>][] }).plugin

  it("names Even Keel's own plugins as folders with an entry, Protection last with its rules", async () => {
    const entries = pluginsOf(sessionConfig({}, [], [], [], undefined, [], '/marks'))
    expect(entries.map(([, options]) => options.loaded)).toEqual([join('/marks', 'user-env'), join('/marks', 'protection')])
    for (const [target] of entries) expect(existsSync(join(fileURLToPath(target), 'index.ts'))).toBe(true)
    const [, rules] = pluginsOf(sessionConfig({}, [], [])).at(-1)!
    expect(entries.at(-1)![1]).toEqual({ ...rules, loaded: join('/marks', 'protection') })
  })

  it('leaves Protection out when it has no rules', () => {
    const protection = { ...DEFAULT_PROTECTION, disabled: [...PROTECTION_GROUPS], opencode: [] }
    expect(pluginsOf(sessionConfig({ protection }, [], [], [], undefined, [], '/marks'))).toHaveLength(1)
  })
})

it('names the plugins that owe a mark and have not written it', () => {
  const config = JSON.stringify({ plugin: ['file:///silent', ['file:///options', { a: 1 }], ['file:///one', { loaded: join(root, 'one') }], ['file:///two', { loaded: join(root, 'two') }]] satisfies PluginEntry[] })
  expect(missingPlugins(config, root)).toEqual(['one', 'two'])
  writeFileSync(join(root, 'one'), '')
  expect(missingPlugins(config, root)).toEqual(['two'])
})
