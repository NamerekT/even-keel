import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { gatewayName, type SessionMcp, type SessionPlugin } from '../agent/contract.js'
import { ASK_PARAM } from '../taskmcp/asks.js'
import { isTasksUrl } from '../taskmcp/server.js'
import { isMemoryUrl } from '../memory/mcp.js'
import { getsCi, isCiUrl } from '../ci/mcp.js'
import { isBrowserUrl } from '../browser/server.js'
import { isLogbookUrl } from '../logbook/server.js'
import { isSecretsUrl } from '../secret-requests/mcp.js'
import { current, enabledPackages, installsFor, pluginKey, type OwnPackages, type PackageInstall, type PackagesFile, type SessionReach } from './model.js'

const ROUTE = /^\/mcp\/([^/]+)\/([^/]+)@([^/@]+)\/([^/]+)$/

export interface LaunchPlaces {
  /** `http://127.0.0.1:<port>` of the MCP gateway. */
  gateway: string
  /** `state/packages`. */
  cache: string
  /** The id of the project: a route outlives a rename of its key. */
  projectId: string
  /** The built-in bridge whose retired predecessor may still be pinned by this task. */
  builtIn?: string
  /** The agent has no question tool of its own: the tasks server's address shows the session `ask_user` (BTN-2138). */
  asks?: boolean
}

/** What a session of the task gets: the gateway's servers, the plugin folders, and the install of each package. */
export interface SessionPackages {
  mcp: SessionMcp[]
  plugins: SessionPlugin[]
  installs: Record<string, string>
}

/**
 * The gateway's address of a server: the route alone finds the install and the project's settings, so a session
 * resumed with its saved flags reaches the same server after a restart of the service.
 */
export function routeOf(projectId: string, name: string, install: string, server: string): string {
  return `/mcp/${encodeURIComponent(projectId)}/${encodeURIComponent(name)}@${encodeURIComponent(install)}/${encodeURIComponent(server)}`
}

export function parseRoute(path: string): { project: string; name: string; install: string; server: string } | null {
  const match = ROUTE.exec(path)
  if (match === null) return null
  try {
    const [project, name, install, server] = match.slice(1).map(decodeURIComponent) as [string, string, string, string]
    return { project, name, install, server }
  } catch {
    return null
  }
}

export function pluginDir(cache: string, name: string, install: string): string {
  return join(cache, name, install, 'plugin')
}

/** The marketplace of one install of a plugin package. */
export function marketplaceName(install: string): string {
  return `ek-${install}`
}

export function marketplaceFile(cache: string, name: string, install: string): string {
  return join(cache, name, install, '.claude-plugin', 'marketplace.json')
}

/** `marketplace.json` beside the install's `plugin` folder: Codex installs a plugin only from a marketplace. */
export function installMarketplace(plugin: string, install: string): Record<string, unknown> {
  return { name: marketplaceName(install), owner: { name: 'Even Keel' }, plugins: [{ name: plugin, source: './plugin' }] }
}

/** Written on the first session of an install, so installs made before Codex read plugins get one too. */
export function ensureMarketplace(cache: string, name: string, install: string, plugin: string): void {
  const file = marketplaceFile(cache, name, install)
  if (existsSync(file)) return
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, `${JSON.stringify(installMarketplace(plugin, install), null, 2)}\n`)
}

/**
 * `fileMemory` — the agent reads the memory folder itself (`readsFileMemory`): the memory server is left out, its plugin
 * stays. The CI server goes only to a fix of main and a chat (`getsCi`, BTN-2043). `task` null — a project chat (BTN-1694): the current installs, its `own` choice over the set (BTN-1696), and
 * no task in the servers' addresses; `chat` — its id, in the addresses of the servers that know a chat (BTN-1890).
 */
export function sessionPackages(
  file: PackagesFile,
  project: string,
  task: string | null,
  places: LaunchPlaces,
  fileMemory = false,
  own: OwnPackages = {},
  chat: string | null = null,
): SessionPackages {
  const mcp: SessionMcp[] = []
  const plugins: SessionPlugin[] = []
  const installs: Record<string, string> = {}
  for (const [name, id] of Object.entries(installsFor(file, project, task, places.builtIn, own))) {
    const record = file.packages[name]
    const install = record?.installs.find((each) => each.id === id)
    if (record === undefined || install === undefined) continue
    installs[name] = id
    if (record.kind === 'plugin' && record.plugin !== undefined) plugins.push(sessionPlugin(places.cache, name, record.plugin.name, install))
    for (const [server, entry] of Object.entries(install.servers)) {
      if (fileMemory && isMemoryUrl(entry.entry.url)) continue
      const ci = isCiUrl(entry.entry.url)
      if (ci && !getsCi(task)) continue
      // The tasks server learns the session's task from its address: the session's own task is in its prompt (BTN-768);
      // the memory server stamps it on what the session writes (BTN-1029); the logbook knows the caller by it (BTN-1782);
      // the CI server tells a fix of main from a chat by it (BTN-2043); the secrets server knows whose request it is (BTN-2075);
      // the browser shows a session only its own tabs (BTN-2207).
      const byChat = isLogbookUrl(entry.entry.url) || isSecretsUrl(entry.entry.url) || isBrowserUrl(entry.entry.url)
      const named = ci || isTasksUrl(entry.entry.url) || isMemoryUrl(entry.entry.url) || byChat
      const caller = task !== null && named ? `?task=${encodeURIComponent(task)}` : chat !== null && byChat ? `?chat=${encodeURIComponent(chat)}` : ''
      const asks = places.asks === true && isTasksUrl(entry.entry.url) ? `${caller === '' ? '?' : '&'}${ASK_PARAM}=1` : ''
      const timeout = entry.entry.timeout
      mcp.push({
        name: server,
        plugin: record.plugin?.name ?? null,
        url: `${places.gateway}${routeOf(places.projectId, name, id, server)}${caller}${asks}`,
        ...(typeof timeout === 'number' && timeout > 0 && { timeout }),
      })
    }
  }
  return { mcp, plugins, installs }
}

function sessionPlugin(cache: string, name: string, plugin: string, install: PackageInstall): SessionPlugin {
  return {
    package: name,
    dir: pluginDir(cache, name, install.id),
    name: plugin,
    marketplace: marketplaceName(install.id),
    marketplaceFile: marketplaceFile(cache, name, install.id),
    servers: Object.keys(install.servers),
  }
}

export function sessionReach(file: PackagesFile, project: string): SessionReach {
  const reach: SessionReach = { plugins: [], servers: [] }
  for (const name of enabledPackages(file, project)) {
    const record = file.packages[name]!
    if (record.plugin !== undefined) reach.plugins.push(pluginKey(record.plugin.name, record.plugin.marketplace))
    for (const server of Object.keys(current(record)?.servers ?? {})) reach.servers.push(gatewayName({ name: server, plugin: record.plugin?.name ?? null, url: '' }))
  }
  return reach
}

/**
 * The package each MCP server of the project's sessions comes from, by the name a session's tools carry
 * (`mcp__<name>__…`): the Leaks page turns a server off through its package (BTN-2032).
 */
export function serverOwners(file: PackagesFile, project: string): Record<string, { pkg: string; server: string }> {
  const owners: Record<string, { pkg: string; server: string }> = {}
  for (const name of enabledPackages(file, project)) {
    const record = file.packages[name]!
    for (const server of Object.keys(current(record)?.servers ?? {})) owners[gatewayName({ name: server, plugin: record.plugin?.name ?? null, url: '' })] = { pkg: name, server }
  }
  return owners
}

/**
 * `enabledPlugins` for `--settings`: every plugin the settings files enable and the set does not bring is turned off,
 * so its skills and hooks stay out of the session as its servers do.
 */
export function otherPlugins(settings: (Record<string, unknown> | undefined)[], set: string[]): Record<string, false> {
  const off: Record<string, false> = {}
  for (const each of settings) {
    const enabled = each?.enabledPlugins
    if (typeof enabled !== 'object' || enabled === null) continue
    for (const [name, on] of Object.entries(enabled)) if (on === true && !set.includes(name)) off[name] = false
  }
  return off
}
