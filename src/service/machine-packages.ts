import { join } from 'node:path'
import { sessionBase } from '../agent/env.js'
import { Browsers } from '../browser/host.js'
import { BrowserMcp } from '../browser/server.js'
import { CLAUDE } from '../claude/name.js'
import { home as dataHome, root } from '../locations.js'
import { Packages } from '../packages/service.js'
import { trackerKeyRules } from '../tracker/adapters.js'
import { installed } from '../updates/watcher.js'
import type { MachineContext } from './machine-context.js'

/** The tasks and chats whose sessions live here, for the browser's tabs; `undefined` — the sessions are not read yet. */
export function liveCallers(ctx: Pick<MachineContext, 'agentsRead' | 'sessions'>): ReadonlySet<string> | undefined {
  if (!ctx.agentsRead) return undefined
  return new Set(ctx.sessions.filter((each) => each.lamp !== 'finished' && each.ended !== true).map((each) => each.task))
}

export function wireMachinePackages(ctx: MachineContext): Packages {
  const baseEnv = () => sessionBase(process.env, ctx.packages.keyNames(), ctx.envFile.own())
  const browsers = new Browsers({
    dir: join(ctx.stateDir, 'browser'),
    env: baseEnv,
    live: () => liveCallers(ctx),
    log: (line) => console.log(line),
    // The engine is asked for while a project's packages are checked: told at once, the change would build the state inside itself.
    onChange: () => void setImmediate(() => ctx.machineChanged()),
  })
  return new Packages({
    // The hub's own machine follows Even Keel's own marketplace; a machine on the network (`planFirst`) the hub's installs (BTN-1689).
    hub: ctx.planFirst !== true,
    hubServers: () => ctx.brief.hubServers(),
    file: join(ctx.stateDir, 'packages.json'),
    cache: join(ctx.stateDir, 'packages'),
    envFile: join(dataHome, '.env'),
    get repos() { return ctx.configStore.current.projects },
    globalDir: ctx.homes.global.dir,
    ownDir: root,
    skillsDir: join(ctx.stateDir, 'skills'),
    claudeConfigs: ctx.claudeConfigs,
    rules: trackerKeyRules(),
    tracker: (project) => ctx.brief.tracker(project),
    serverOverride: (project, name, server) => ctx.brief.serverOf(project, name, server),
    agentOf: (project) => ctx.homes.find(ctx.choiceFor(project).account)?.agent ?? CLAUDE,
    updateMarketplace: (marketplace) => ctx.agentOf(ctx.homes.global).updateMarketplace!(ctx.homes.global, marketplace, ctx.PLUGIN_UPDATE_TIMEOUT_MS),
    addMarketplace: (dir) => ctx.agentOf(ctx.homes.global).addMarketplace!(ctx.homes.global, dir, ctx.PLUGIN_UPDATE_TIMEOUT_MS),
    baseEnv,
    browser: { mcp: new BrowserMcp(browsers, installed(root).version), host: browsers },
    poolOf: () => ({}),
    port: ctx.mcpPort,
    log: (line) => console.log(line),
    onChange: () => ctx.machineChanged(),
    waited: (project) => ctx.brief.active().some((chain) => chain.project === project && !chain.paused),
  })
}
