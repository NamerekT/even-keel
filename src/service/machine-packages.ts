import { join } from 'node:path'
import { sessionBase } from '../agent/env.js'
import { Addresses, thisMachine } from '../browser/addresses.js'
import { asksOf } from '../browser/asks.js'
import { Browsers, type Caller } from '../browser/host.js'
import { serveLocal } from '../browser/local-door.js'
import { DEFAULT_RISKY } from '../browser/risky.js'
import { BrowserRoad, type BrowserRoadDeps } from '../browser/road.js'
import { askSecret } from '../browser/secret-answer.js'
import { BrowserMcp } from '../browser/server.js'
import { chatOf } from '../browser/unshown.js'
import { CLAUDE } from '../claude/name.js'
import { listenOf, localUrlOf, type EvenKeelConfig } from '../config.js'
import { hubUrlOf, MACHINES_PORT, machinesPortOf } from '../link/address.js'
import { home as dataHome, root } from '../locations.js'
import { Packages } from '../packages/service.js'
import { mintRunKey } from '../secret-requests/run-key.js'
import { trackerKeyRules } from '../tracker/adapters.js'
import { installed } from '../updates/watcher.js'
import type { MachineContext } from './machine-context.js'

/** The tasks and chats whose sessions live here, for the browser's tabs; `undefined` — the sessions are not read yet. */
export function liveCallers(ctx: Pick<MachineContext, 'agentsRead' | 'sessions'>): ReadonlySet<string> | undefined {
  if (!ctx.agentsRead) return undefined
  return new Set(ctx.sessions.filter((each) => each.lamp !== 'finished' && each.ended !== true).map((each) => each.task))
}

/** The folder of a caller's session, the living one before those that ended: a new session of a task may work in another. */
export function folderOf(sessions: MachineContext['sessions'], { task, chat }: Caller): string | undefined {
  const own = sessions.filter((each) => each.task === (task ?? chat) && each.cwd !== '')
  return (own.find((each) => each.lamp !== 'finished' && each.ended !== true) ?? own[0])?.cwd
}

/** Even Keel by the names of its hub: the page behind a proxy or on its own port, and the machines' link. */
export function keelUrls({ allowedHosts, machinesAddress }: Pick<EvenKeelConfig, 'allowedHosts' | 'machinesAddress'>, ports: number[]): string[] {
  const link = machinesAddress === null ? undefined : hubUrlOf(machinesAddress, MACHINES_PORT)
  const hosts = new Set([...allowedHosts, ...(link === undefined ? [] : [new URL(link).hostname])])
  return [...(link === undefined ? [] : [link]), ...[...hosts].flatMap((host) => [`https://${host}`, `http://${host}`, ...new Set(ports.map((port) => `http://${host}:${port}`))])]
}

export function wireMachinePackages(ctx: MachineContext): Packages {
  const baseEnv = () => sessionBase(process.env, ctx.packages.keyNames(), ctx.envFile.own())
  const ports = () => [ctx.listen.port, ctx.mcpPort, machinesPortOf(process.env)]
  const addresses = new Addresses({
    ports,
    urls: () => keelUrls(ctx.configStore.current, [ctx.listen.port, listenOf(process.env).port, machinesPortOf(process.env)]),
  })
  const folder = (caller: Caller) => folderOf(ctx.sessions, caller)
  const browsers: Browsers = new Browsers({
    dir: join(ctx.stateDir, 'browser'),
    env: baseEnv,
    live: () => liveCallers(ctx),
    folder,
    log: (line) => console.log(line),
    // The engine is asked for while a project's packages are checked: told at once, the change would build the state inside itself.
    onChange: () => void setImmediate(() => ctx.machineChanged()),
    addresses,
    shownElsewhere: () => road.callers(),
    rules: (project) => ctx.configStore.current.settings[project]?.browser ?? { own: [], allowed: [] },
    asks: () => asksOf(ctx.configStore.current),
    // A hub of an earlier version sends none.
    risky: () => ctx.configStore.current.browserRisky ?? DEFAULT_RISKY,
    unattended: () => ctx.brief.unattended,
    secret: ({ project, task, chat }, name, origin) => {
      const signing = ctx.brief.runKey()
      return askSecret(localUrlOf(ctx.listen), signing === undefined ? undefined : mintRunKey(signing, { project, task, chat }), name, origin)
    },
  })
  // The link to the hub is made after the packages.
  let throughHub: BrowserRoadDeps['app'] | undefined
  const road = new BrowserRoad({
    local: new BrowserMcp(browsers, installed(root).version),
    app: async (ask) => throughHub?.({ ...ask, here: { hosts: thisMachine(), ports: ports() } }),
    leave: (tab) => browsers.leave(tab),
    openFor: (tab, url) => browsers.openFor(tab, url),
    folder,
    fileAddress: (caller, file) => browsers.fileAddress(caller, file),
    personFile: (caller, file) => browsers.personAddress(caller, file),
    has: (caller, name) => browsers.has(caller, name),
    lost: (caller, name) => browsers.lost(caller, name),
    inApp: (caller, names) => browsers.forget(caller, names),
    unshown: (caller, files) => browsers.unshown(caller, files),
    log: (line) => console.log(line),
  })
  return new Packages({
    // The hub's own machine follows Even Keel's own marketplace; a machine on the network (`planFirst`) the hub's installs (BTN-1689).
    hub: ctx.planFirst !== true,
    hubServers: () => ctx.brief.hubServers(),
    hubMissing: () => ctx.brief.hubMissing(),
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
    browser: {
      mcp: road,
      host: browsers,
      app: { through: (ask) => void (throughHub = ask), move: (tab, app) => road.move(tab, app), open: (tab, url, into, file) => road.openFor(tab, url, into, file), local: (tunnel) => serveLocal(tunnel, addresses) },
      unshown: async (sessionId, files) => {
        const chat = chatOf(ctx.startedPackages.of(sessionId))
        return chat === undefined ? [] : road.unshown(chat, files)
      },
    },
    poolOf: () => ({}),
    port: ctx.mcpPort,
    log: (line) => console.log(line),
    onChange: () => {
      ctx.machineChanged()
      ctx.liveApply.sweep()
    },
    live: { ownOf: (holder) => ctx.startedPackages.ownOf(holder), opened: (holder) => void ctx.liveApply.apply(holder) },
    waited: (project) => ctx.brief.active().some((chain) => chain.project === project && !chain.paused),
  })
}
