import { isCiUrl } from '../ci/mcp.js'
import { sameJson } from '../machine/facts.js'
import { isMemoryUrl } from '../memory/mcp.js'
import { isSecretsUrl } from '../secret-requests/mcp.js'
import { isTasksUrl } from '../taskmcp/server.js'
import { hubOwned, McpGateway, withoutAuthorization, type GatewayTarget, type LocalMcp } from './gateway.js'
import { applySettings, keysOf, substitute, substituteText } from './keys.js'
import { routeOf } from './launch.js'
import type { PackagesFile, ServerEntry } from './model.js'
import type { PackagesDeps } from './service.js'
import { withOverride } from './stdio.js'

type TargetDeps = Pick<PackagesDeps, 'rules' | 'poolOf' | 'oauth' | 'refuseDeletes' | 'serverOverride'>
type Route = { project: string; name: string; install: string; server: string }

/**
 * The route's target with its entry's placeholders still in it: `entry` is the target's entry before `substitute`,
 * `missing` — the variables its server needs and the pool lacks.
 */
function unfilledTarget(file: PackagesFile, deps: TargetDeps, route: Route): (Omit<GatewayTarget, 'entry'> & { entry: ServerEntry; values: Record<string, string>; missing: string[] }) | null {
  const project = route.project
  const record = file.packages[route.name]
  const server = record?.installs.find((each) => each.id === route.install)?.servers[route.server]
  if (server === undefined) return null
  const own = withOverride(server.entry, deps.serverOverride?.(project, route.name, route.server))
  let entry = applySettings(own, { ...record?.settings, ...file.projects[project]?.settings[route.name] })
  const oauth = deps.oauth?.(project, route.server, entry.url)
  if (oauth) entry = withoutAuthorization(entry)
  const keys = keysOf(route.server, entry, deps.rules, deps.poolOf(project))
  const refuseDeletes = deps.refuseDeletes?.(project, route.server)
  return { entry, values: keys.values, missing: keys.missing, npm: server.npm?.name ?? null, env: keys.env, secrets: Object.values(keys.values), ...(oauth === undefined ? {} : { oauth }), ...(refuseDeletes === undefined ? {} : { refuseDeletes }) }
}

export function packageTarget(file: PackagesFile, deps: TargetDeps, route: Route): GatewayTarget | null {
  const target = unfilledTarget(file, deps, route)
  if (target === null) return null
  const { values, entry, missing: _missing, ...rest } = target
  return { entry: substitute(entry, values), ...rest }
}

/** What the hub tells machines of the servers its gateway owns. */
export interface HubOwned {
  routes: string[]
  /** By route, the variables its server needs and the hub lacks: only the hub can tell (EKR-258). A route with every key is left out. */
  missing: Record<string, string[]>
}

/**
 * The routes of the projects' servers the hub's gateway owns: the hub publishes only these names to machines, never the
 * resolved targets holding its keys. A project's key pool copies the whole environment, so it is read once per project.
 */
export function hubRoutes(file: PackagesFile, deps: TargetDeps, projects: string[]): HubOwned {
  const pools = new Map<string, NodeJS.ProcessEnv>()
  const kept: TargetDeps = {
    rules: deps.rules,
    poolOf: (project) => pools.get(project) ?? pools.set(project, deps.poolOf(project)).get(project)!,
    ...(deps.oauth !== undefined && { oauth: deps.oauth }),
    ...(deps.refuseDeletes !== undefined && { refuseDeletes: deps.refuseDeletes }),
    ...(deps.serverOverride !== undefined && { serverOverride: deps.serverOverride }),
  }
  const owned: HubOwned = { routes: [], missing: {} }
  for (const project of projects) {
    for (const [name, record] of Object.entries(file.packages)) {
      for (const install of record.installs) {
        for (const server of Object.keys(install.servers)) {
          // Only the address is filled in: copying the whole entry with its keys is most of a route's cost (BTN-2158).
          const target = unfilledTarget(file, kept, { project, name, install: install.id, server })
          if (target === null) continue
          const url = typeof target.entry.url === 'string' ? substituteText(target.entry.url, target.values) : target.entry.url
          // The memory server is the hub's records, never a machine's (BTN-1029); the CI server its CI watches (BTN-2043).
          const hubOnly = isMemoryUrl(url) || isCiUrl(url) || isSecretsUrl(url)
          if (!hubOnly && (isTasksUrl(url) || !hubOwned(target))) continue
          const route = routeOf(project, name, install.id, server)
          owned.routes.push(route)
          if (target.missing.length > 0) owned.missing[route] = target.missing
        }
      }
    }
  }
  return owned
}

type HubDeps = TargetDeps & Pick<PackagesDeps, 'repos' | 'baseEnv' | 'tasks' | 'memory' | 'log'> & {
  /** Read anew at each call: one changed in place would pass for unchanged. */
  catalog: () => PackagesFile
  /**
   * All that `poolOf`, `oauth`, `refuseDeletes` and `serverOverride` read of the projects now: an object replaced whole on
   * a change as it is, one changed in place as a copy. Left out — `owned` works its answer out at every call.
   */
  inputs?: (projects: string[]) => unknown
  logbook?: LocalMcp
  ci?: LocalMcp
  secrets?: LocalMcp
}

/** The hub's gateway owns tracker credentials, OAuth, tasks and memory; the machine only receives its route names. */
export class PackageHub {
  private readonly gateway: McpGateway
  private kept: { from: unknown; owned: HubOwned } | undefined

  constructor(private readonly deps: HubDeps) {
    this.gateway = new McpGateway({
      resolve: (route) => packageTarget(deps.catalog(), deps, route),
      baseEnv: deps.baseEnv,
      tasks: deps.tasks,
      memory: deps.memory,
      ...(deps.ci !== undefined && { ci: deps.ci }),
      ...(deps.secrets !== undefined && { secrets: deps.secrets }),
      ...(deps.logbook !== undefined && { logbook: deps.logbook }),
      log: deps.log,
    })
  }

  start(): Promise<void> { return this.gateway.listen(0) }
  close(): Promise<void> { return this.gateway.close() }
  get hubOrigin(): string | undefined { return this.gateway.listening ? this.gateway.origin : undefined }

  /** Every brief of every machine asks, and the answer seldom changes: it is kept while what it comes from does (BTN-2811). */
  owned(): HubOwned {
    const catalog = this.deps.catalog()
    const projects = Object.keys(this.deps.repos)
    if (this.deps.inputs === undefined) return hubRoutes(catalog, this.deps, projects)
    const from = [catalog, projects, this.deps.inputs(projects)]
    if (this.kept === undefined || !sameJson(this.kept.from, from)) this.kept = { from, owned: hubRoutes(catalog, this.deps, projects) }
    return this.kept.owned
  }

  hubServers(): string[] {
    return this.owned().routes
  }
}
