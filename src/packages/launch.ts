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
import { current, enabledPackages, installsFor, pluginKey, type OwnPackages, type PackageInstall, type PackageRecord, type PackagesFile, type SessionReach } from './model.js'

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
  /** The servers of the installed packages that are off, on their current installs (`declaredServers`). */
  spare: SessionMcp[]
  plugins: SessionPlugin[]
  installs: Record<string, string>
  /** The servers each installed package gives the session, on or off; one with none has only skills and hooks. */
  servers: Record<string, SessionMcp[]>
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
 * `pinnedBy` — whose pins name the installs: a live chat's own for a change of its set (BTN-2319), else the task's.
 */
export function sessionPackages(
  file: PackagesFile,
  project: string,
  task: string | null,
  places: LaunchPlaces,
  fileMemory = false,
  own: OwnPackages = {},
  chat: string | null = null,
  pinnedBy: string | null = task,
): SessionPackages {
  const mcp: SessionMcp[] = []
  const plugins: SessionPlugin[] = []
  const installs: Record<string, string> = {}
  const servers: Record<string, SessionMcp[]> = {}
  const serversOf = (name: string, record: PackageRecord, install: PackageInstall) => sessionServers(name, record, install, { task, chat, places, fileMemory })
  for (const [name, id] of Object.entries(installsFor(file, project, pinnedBy, places.builtIn, own))) {
    const record = file.packages[name]
    const install = record?.installs.find((each) => each.id === id)
    if (record === undefined || install === undefined) continue
    installs[name] = id
    if (record.kind === 'plugin' && record.plugin !== undefined) plugins.push(sessionPlugin(places.cache, name, record.plugin.name, install))
    servers[name] = serversOf(name, record, install)
    mcp.push(...servers[name])
  }
  const spare: SessionMcp[] = []
  for (const [name, record] of Object.entries(file.packages)) {
    const install = current(record)
    if (install === undefined || servers[name] !== undefined) continue
    servers[name] = serversOf(name, record, install)
    if (record.removed !== true) spare.push(...servers[name])
  }
  return { mcp, spare, plugins, installs, servers }
}

function sessionServers(name: string, record: PackageRecord, install: PackageInstall, { task, chat, places, fileMemory }: { task: string | null; chat: string | null; places: LaunchPlaces; fileMemory: boolean }): SessionMcp[] {
  return Object.entries(install.servers).flatMap(([server, { entry }]): SessionMcp[] => {
    if (fileMemory && isMemoryUrl(entry.url)) return []
    const ci = isCiUrl(entry.url)
    if (ci && !getsCi(task)) return []
    // The tasks server learns the session's task from its address: the session's own task is in its prompt (BTN-768);
    // the memory server stamps it on what the session writes (BTN-1029); the logbook knows the caller by it (BTN-1782);
    // the CI server tells a fix of main from a chat by it (BTN-2043); the secrets server knows whose request it is (BTN-2075);
    // the browser shows a session only its own tabs (BTN-2207).
    const byChat = isLogbookUrl(entry.url) || isSecretsUrl(entry.url) || isBrowserUrl(entry.url)
    const named = ci || isTasksUrl(entry.url) || isMemoryUrl(entry.url) || byChat
    const caller = task !== null && named ? `?task=${encodeURIComponent(task)}` : chat !== null && byChat ? `?chat=${encodeURIComponent(chat)}` : ''
    const asks = places.asks === true && isTasksUrl(entry.url) ? `${caller === '' ? '?' : '&'}${ASK_PARAM}=1` : ''
    const { timeout } = entry
    return [{
      name: server,
      plugin: record.plugin?.name ?? null,
      url: `${places.gateway}${routeOf(places.projectId, name, install.id, server)}${caller}${asks}`,
      ...(typeof timeout === 'number' && timeout > 0 && { timeout }),
    }]
  })
}

/** The query of a server's address in a session whose set changes while it lives: `live=<task or chat>` (`LiveSet`). */
export const LIVE_PARAM = 'live'

/**
 * The servers a Claude `--bg` session is started with (BTN-2319): its own and the `spare` ones, empty until their
 * package is turned on, in one order, each on the address that `LiveSet` answers. A package turned on or off then
 * changes nothing on the session's command line. A spare server under a name of the set's own is left out.
 */
export function declaredServers(holder: string, mcp: readonly SessionMcp[], spare: readonly SessionMcp[]): SessionMcp[] {
  const byName = new Map<string, SessionMcp>()
  for (const each of [...mcp, ...spare]) if (!byName.has(gatewayName(each))) byName.set(gatewayName(each), each)
  return [...byName]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, each]) => ({ ...each, url: `${each.url}${each.url.includes('?') ? '&' : '?'}${LIVE_PARAM}=${encodeURIComponent(holder)}` }))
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
