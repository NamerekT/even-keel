import type { PackageCell, PackageView } from '../state.js'
import { pluginKey, type PackagesFile } from './model.js'
import { availablePlugins, hasExtras, locatePlugin, ownMarketplace, pluginServers } from './plugins.js'

/** A plugin of Even Keel's own marketplace, and what it would bring. */
export interface OwnPlugin {
  /** Its package's name. */
  name: string
  plugin: string
  marketplace: string
  servers: string[]
  extras: boolean
}

/** Every plugin of the checkout's marketplace, read from its folder: nothing is downloaded or installed for it. */
export function ownPlugins(globalDir: string, ownDir: string): OwnPlugin[] {
  const own = ownMarketplace(ownDir)
  return availablePlugins(globalDir, ownDir).flatMap(({ plugin, marketplace }) => {
    if (marketplace !== own) return []
    const base = { name: pluginKey(plugin, marketplace), plugin, marketplace }
    try {
      const { dir } = locatePlugin(globalDir, plugin, marketplace, ownDir)
      return [{ ...base, servers: Object.keys(pluginServers(dir)), extras: hasExtras(dir) }]
    } catch {
      return [{ ...base, servers: [], extras: false }]
    }
  })
}

/** The own plugins the catalog lacks, one removed but still held by a task among them: the page lists them off (BTN-2223). */
export function offeredPlugins(file: PackagesFile, own: OwnPlugin[]): OwnPlugin[] {
  return own.filter(({ name }) => file.packages[name] === undefined || file.packages[name].removed === true)
}

/** The row of an own plugin that is off and not installed; it has no record in the file, so nothing installs it. */
export function offeredView({ name, servers, extras }: OwnPlugin): PackageView {
  return {
    name,
    kind: 'plugin',
    offered: true,
    installed: false,
    version: null,
    latest: null,
    fetched: null,
    installing: false,
    error: null,
    note: null,
    default: false,
    settings: {},
    servers,
    unpinned: [],
    scripts: null,
    extras,
    removed: false,
    builtIn: false,
  }
}

export const offeredCell = (): PackageCell => ({ choice: null, enabled: false, own: {}, problems: [] })

/** Drops a package that has no install and is on nowhere: its row is the marketplace's again. Answers whether it did. */
export function dropIdle(file: PackagesFile, name: string): boolean {
  const record = file.packages[name]
  if (record === undefined || record.removed === true || record.installs.length > 0 || record.default) return false
  if (Object.values(file.projects).some((set) => set.on.includes(name))) return false
  delete file.packages[name]
  forgetChoices(file, name)
  return true
}

/** The projects' choices and values of a package that leaves the catalog. */
export function forgetChoices(file: PackagesFile, name: string): void {
  for (const set of Object.values(file.projects)) {
    set.on = set.on.filter((each) => each !== name)
    set.off = set.off.filter((each) => each !== name)
    delete set.settings[name]
  }
}
