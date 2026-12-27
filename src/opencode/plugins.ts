import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { SessionStart } from '../agent/contract.js'

/** An entry of the config's `plugin` key: a target, or one with its options. */
export type PluginEntry = string | [target: string, options: Record<string, unknown>]

/**
 * One of Even Keel's own OpenCode plugins as the entry the version takes: a script next to this module for 1.x (`.ts`
 * under the tests), a folder of `v2/` for OpenCode 2, which skips a script with only a warning in its log. `marks` —
 * the folder of the load marks, given only for OpenCode 2.
 */
export function ownPlugin(name: 'user-env' | 'protection' | 'own-rules', options: Record<string, unknown> = {}, marks?: string): PluginEntry {
  if (marks !== undefined) return [new URL(`./v2/${name}`, import.meta.url).href, { ...options, loaded: join(marks, name) }]
  const target = new URL(`./${name}-plugin.${import.meta.url.endsWith('.ts') ? 'ts' : 'js'}`, import.meta.url).href
  return Object.keys(options).length === 0 ? target : [target, options]
}

/**
 * The OpenCode plugins of the project's plugin packages: the scripts in a package's `opencode/` folder, as the file
 * URLs the `plugin` key of OpenCode 1.x loads (the `agent-bridge` package's hooks, BTN-274).
 */
export function pluginFiles(start: Pick<SessionStart, 'plugins'>): string[] {
  return (start.plugins ?? []).flatMap((plugin) => scriptsOf(plugin.dir))
}

function scriptsOf(plugin: string): string[] {
  const dir = join(plugin, 'opencode')
  let files: string[]
  try {
    files = readdirSync(dir)
  } catch {
    return []
  }
  return files.filter((file) => /\.m?js$/.test(file)).sort().map((file) => pathToFileURL(join(dir, file)).href)
}

/**
 * The same for OpenCode 2, which loads a folder: a package's `opencode2/`. One whose `package.json` has
 * `"evenKeel": { "loadMark": true }` writes the file of its `loaded` option once it is set up, and a turn without that
 * file is stopped (`missingPlugins`). `outdated` — the packages that bring only 1.x scripts: OpenCode 2 would run the
 * session without them.
 */
export function pluginFolders(start: Pick<SessionStart, 'plugins'>, marks: string): { entries: PluginEntry[]; outdated: string[] } {
  const entries: PluginEntry[] = []
  const outdated: string[] = []
  for (const plugin of start.plugins ?? []) {
    const dir = join(plugin.dir, 'opencode2')
    if (!existsSync(dir)) {
      if (scriptsOf(plugin.dir).length > 0) outdated.push(plugin.name)
      continue
    }
    const target = pathToFileURL(dir).href
    entries.push(writesMark(dir) ? [target, { loaded: join(marks, plugin.name) }] : target)
  }
  return { entries, outdated }
}

function writesMark(dir: string): boolean {
  try {
    return JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))?.evenKeel?.loadMark === true
  } catch {
    return false
  }
}

/** The plugins of a session's config that owe a load mark and have not written it, by name. */
export function missingPlugins(config: string, marks: string): string[] {
  const entries = (JSON.parse(config) as { plugin: PluginEntry[] }).plugin
  return entries.flatMap((entry) => {
    const loaded = typeof entry === 'string' ? undefined : entry[1].loaded
    return typeof loaded !== 'string' || existsSync(loaded) ? [] : [loaded.slice(marks.length + 1)]
  })
}
