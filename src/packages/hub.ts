import { isCiUrl } from '../ci/mcp.js'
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

/** The route's target with its entry's placeholders still in it: `entry` is the target's entry before `substitute`. */
function unfilledTarget(file: PackagesFile, deps: TargetDeps, route: Route): (Omit<GatewayTarget, 'entry'> & { entry: ServerEntry; values: Record<string, string> }) | null {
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
  return { entry, values: keys.values, npm: server.npm?.name ?? null, env: keys.env, secrets: Object.values(keys.values), ...(oauth === undefined ? {} : { oauth }), ...(refuseDeletes === undefined ? {} : { refuseDeletes }) }
}

export function packageTarget(file: PackagesFile, deps: TargetDeps, route: Route): GatewayTarget | null {
  const target = unfilledTarget(file, deps, route)
  if (target === null) return null
  const { values, entry, ...rest } = target
  return { entry: substitute(entry, values), ...rest }
}

/**
 * The routes of the projects' servers the hub's gateway owns: the hub publishes only these names to machines, never the
 * resolved targets holding its keys. A project's key pool copies the whole environment, so it is read once per project.
 */
export function hubRoutes(file: PackagesFile, deps: TargetDeps, projects: string[]): string[] {
  const pools = new Map<string, NodeJS.ProcessEnv>()
  const kept: TargetDeps = {
    rules: deps.rules,
    poolOf: (project) => pools.get(project) ?? pools.set(project, deps.poolOf(project)).get(project)!,
    ...(deps.oauth !== undefined && { oauth: deps.oauth }),
    ...(deps.refuseDeletes !== undefined && { refuseDeletes: deps.refuseDeletes }),
    ...(deps.serverOverride !== undefined && { serverOverride: deps.serverOverride }),
  }
  const routes: string[] = []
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
          if (hubOnly || (!isTasksUrl(url) && hubOwned(target))) routes.push(routeOf(project, name, install.id, server))
        }
      }
    }
  }
  return routes
}

/** The hub's gateway owns tracker credentials, OAuth, tasks and memory; the machine only receives its route names. */
export class PackageHub {
  private readonly gateway: McpGateway

  constructor(private readonly deps: TargetDeps & Pick<PackagesDeps, 'repos' | 'baseEnv' | 'tasks' | 'memory' | 'log'> & { catalog: () => PackagesFile; logbook?: LocalMcp; ci?: LocalMcp; secrets?: LocalMcp }) {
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

  hubServers(): string[] {
    return hubRoutes(this.deps.catalog(), this.deps, Object.keys(this.deps.repos))
  }
}
