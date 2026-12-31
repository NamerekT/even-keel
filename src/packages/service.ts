import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Duplex } from 'node:stream'
import type { SessionPlugin, SessionStart } from '../agent/contract.js'
import type { ConsentAnswer, ConsentCard } from '../browser/consents.js'
import type { DownloadAct, TabDownload } from '../browser/download-list.js'
import type { Browsers } from '../browser/host.js'
import type { Cast } from '../browser/mirror-shape.js'
import type { TabChannel, TabSink, TabTarget } from '../browser/live.js'
import type { BrowserRoad, BrowserRoadDeps, IntoApp } from '../browser/road.js'
import type { SignOut, SiteRow } from '../browser/site-book.js'
import type { UnshownPage, UnshownPages } from '../browser/unshown.js'
import { fail, notice, noticeOf, type Notice } from '../notice/notice.js'
import type { ServerOverride } from '../link/view.js'
import { readsFileMemory } from '../memory/mcp.js'
import { asksThroughTasks } from '../taskmcp/asks.js'
import type { KeyView, PackagesHeld, PackagesView, PackageView, ProjectPackages } from '../state.js'
import { TASKS_SERVER } from '../taskmcp/server.js'
import { PassMemo, RunMemo } from '../pass-memo.js'
import { bringsServer, NEEDS_USER, Probes, projectPackages } from './check.js'
import { hubOwned, McpGateway, withoutAuthorization, type GatewayHub, type GatewayOAuth, type GatewayTarget, type LocalMcp } from './gateway.js'
import { applySettings, keysOf, substitute, upsertEnv, type KeyRules } from './keys.js'
import { ensureMarketplace, otherPlugins, pluginDir, routeOf, serverOwners, sessionPackages, sessionReach, type LaunchPlaces, type SessionPackages } from './launch.js'
import type { LiveRoute } from './live-set.js'
import { catalogFor, followCatalog, type CatalogBrief } from './follow.js'
import { Installs } from './installs.js'
import { current, defaultsOf, enabledIn, installsFor, keepBuiltIn, OWN_SKILLS_PACKAGE, packageSettings, pluginKey, retireCheckpoint, retireOwnSkills, unpinned, type OwnPackages, type PackageInstall, type PackagesFile, type ServerEntry, type SessionReach } from './model.js'
import { repoImports, seedCatalog } from './repo-reads.js'
import { dropIdle, forgetChoices, offeredCell, offeredPlugins, offeredView, ownPlugins, type OwnPlugin } from './own.js'
import { Pins } from './pins.js'
import { pageSettings, SERVER_NAME } from './settings.js'
import { availablePlugins, builtInPackage, FETCHED, knowsMarketplace, locatePlugin, ownMarketplace, ownPackage, pluginOffer, readJson, serversIn, TASKS_PLUGIN } from './plugins.js'
import { loadPackages, savePackages } from './store.js'
import { heldPackages } from './held.js'
import { hubRoutes, packageTarget } from './hub.js'
import { stdioOf, type StdioServer } from './stdio.js'
import { isNewer } from './version.js'

/** How long the marketplaces' plugin lists and versions are kept before they are read again. */
const AVAILABLE_MS = 60_000

type Offer = ReturnType<typeof pluginOffer>

export interface PackagesDeps {
  /** False for a machine elsewhere: it follows the hub's installs instead of Even Keel's own marketplace (`ownCurrent`). */
  hub?: boolean
  hubServers?: () => string[]
  /** By route of `hubServers`, the variables the hub lacks for its server (EKR-258): this machine has no keys to look at. */
  hubMissing?: () => Readonly<Record<string, string[]>>
  /** `state/packages.json`. */
  file: string
  /** `state/packages`. */
  cache: string
  /** Even Keel's own `.env`: the pool of keys. */
  envFile: string
  /** The repository of each project, by id. */
  repos: Record<string, string>
  /** The global configuration folder: its marketplaces and installed plugins, its `settings.json`. */
  globalDir: string
  /** Even Keel's checkout: its `.claude-plugin/marketplace.json` offers its own plugins. */
  ownDir: string
  /** `state/skills`: where the retired package of the user's own skills was built (`retireOwnSkills`); removed at start. */
  skillsDir: string
  /** `.claude.json` files sessions read: their user scope servers seed the catalog. */
  claudeConfigs: () => string[]
  rules: KeyRules
  /** The MCP server of the project's tracker; `required` — `brief` is off, so its sessions cannot do without it; `also` — the tasks server when it serves the tracker. */
  tracker: (project: string) => { server: string; required: boolean; also?: string } | undefined
  /** The agent of the account the project's next session runs on. */
  agentOf: (project: string) => string
  /** `claude plugin marketplace update <marketplace>` in the global configuration. */
  updateMarketplace: (marketplace: string) => Promise<void>
  /** `claude plugin marketplace add <dir>` in the global configuration. */
  addMarketplace: (dir: string) => Promise<void>
  /** The environment of a server process before its own variables. */
  baseEnv: () => NodeJS.ProcessEnv
  /**
   * The keys the project's servers take, its tracker profile's among them (`keyPool`), and over them the package keys
   * sessions asked for (`KeptSecrets.poolKeys`, BTN-2076); by project id.
   */
  poolOf: (project: string) => NodeJS.ProcessEnv
  oauth?: (project: string, server: string, url: unknown) => GatewayOAuth | undefined
  /** The tracker whose deletes the project's Protection refuses, when the server is that tracker's. */
  refuseDeletes?: (project: string, server: string) => string | undefined
  /** A machine elsewhere's own stdio command of a package's server in the project, from the hub's brief (BTN-994). */
  serverOverride?: (project: string, name: string, server: string) => ServerOverride | undefined
  /** Even Keel's own tasks server, answered by the gateway (BTN-768). */
  tasks?: LocalMcp
  /** Even Keel's own memory server, answered by the hub's gateway (BTN-1029). */
  memory?: LocalMcp
  /** The browsers of this machine and the server its gateway answers with (BTN-2207); closed with the packages. */
  browser?: {
    mcp: LocalMcp
    host: Pick<Browsers, 'want' | 'warm' | 'problem' | 'sites' | 'signOut' | 'watch' | 'download' | 'downloads' | 'actDownload' | 'show' | 'openFor' | 'personAddress' | 'closeFor' | 'consents' | 'close'>
    /** The person's desktop app (BTN-2365, `docs/browser/app.md`); absent — tabs live here alone. */
    app?: {
      through(ask: BrowserRoadDeps['app']): void
      move: BrowserRoad['move']
      open: BrowserRoad['openFor']
      /** Answers a tunnel to this machine's `localhost`. */
      local(tunnel: Duplex): void
    }
    /** For the package's `Stop` hook (BTN-2574). */
    unshown?: UnshownPages
  }
  port: number
  log: (line: string) => void
  /** The view or what a project is held on changed. */
  onChange: () => void
  /** The project has a chain running, not paused: its failing servers are asked again at least once a minute (BTN-1518). */
  waited?: (project: string) => boolean
  /** The sessions whose set changes while they live (BTN-2319): a chat's own choice, and that a session of the task or chat opened a server's stream. */
  live?: { ownOf: (holder: string) => OwnPackages | undefined; opened: (holder: string) => void }
}

/** Packages of the projects (BTN-174): the catalog, each project's set, the pins of running tasks, the keys and the gateway. */
export class Packages {
  private file: PackagesFile
  private readonly installs: Installs
  private readonly pins: Pins
  /** The outcome of each package's last update. */
  private readonly notes = new Map<string, Notice>()
  /** The machine's gateway: sessions and probes reach their servers here. */
  private readonly gateway: McpGateway
  private readonly probes: Probes
  private gatewayError: Notice | null = null
  private imports: Record<string, string[]> = {}
  private plugins: { at: number; list: PackagesView['available']; own: OwnPlugin[]; marketplace: PackagesView['marketplace'] } | undefined
  private offers: { at: number; byName: Map<string, Offer> } | undefined
  private readonly checks = new PassMemo()
  private readonly runs = new RunMemo()

  /** The package every project has (BTN-986); `undefined` when the checkout's marketplace lacks the plugin. */
  private readonly builtIn: string | undefined
  /** Checks Even Keel's own marketplace for newer plugins once a minute (`ownCurrent`). */
  private ownTimer: NodeJS.Timeout | undefined

  constructor(private readonly deps: PackagesDeps) {
    this.builtIn = builtInPackage(deps.ownDir)
    const loaded = loadPackages(deps.file)
    this.file = loaded ?? seedCatalog(deps, this.builtIn)
    const retired = this.builtIn === undefined ? undefined : retireCheckpoint(this.file, this.builtIn)
    if (retired !== undefined) deps.log(`packages: ${retired} replaced by ${this.builtIn}`)
    const repaired = loaded === undefined || this.builtIn === undefined ? [] : keepBuiltIn(this.file, this.builtIn)
    if (repaired.length > 0) deps.log(`packages: ${this.builtIn} is built in and restored: ${repaired.join(', ')}`)
    const ownSkills = retireOwnSkills(this.file)
    if (ownSkills) deps.log(`packages: ${OWN_SKILLS_PACKAGE} removed: the user's skills reach every agent from the config store`)
    if (loaded === undefined || retired !== undefined || repaired.length > 0 || ownSkills) savePackages(deps.file, this.file)
    rmSync(join(deps.cache, OWN_SKILLS_PACKAGE), { recursive: true, force: true })
    rmSync(deps.skillsDir, { recursive: true, force: true })
    this.pins = new Pins({
      file: () => this.file,
      log: deps.log,
      changed: () => {
        this.prune()
        this.save()
      },
    })
    this.installs = new Installs({
      deps,
      file: () => this.file,
      local: () => this.local,
      recordOf: (name) => this.recordOf(name),
      forgetOffer: (name) => this.offers?.byName.delete(name),
      prune: () => this.prune(),
      save: () => this.save(),
    })
    this.gateway = new McpGateway({
      resolve: (route) => this.target(route),
      baseEnv: deps.baseEnv,
      log: deps.log,
      tasks: deps.tasks,
      memory: deps.memory,
      ...(deps.browser !== undefined && { browser: deps.browser.mcp }),
      live: {
        wants: (project, holder, name) => installsFor(this.file, project, holder, this.builtIn, deps.live?.ownOf(holder))[name] !== undefined,
        pathOf: (route) => this.livePath(route),
        opened: (holder) => deps.live?.opened(holder),
      },
    })
    this.probes = new Probes({
      urlOf: (project, name, install, server) => (this.gateway.listening ? `${this.gateway.origin}${routeOf(project, name, install, server)}` : undefined),
      now: () => Date.now(),
      onChange: deps.onChange,
      ...(deps.waited === undefined ? {} : { waited: deps.waited }),
    })
  }

  /** Listens, installs every package with no install yet (an own one only while it is on somewhere, BTN-2223) and again every install whose folder is gone, and reads the repositories' `.mcp.json` to offer. */
  async start(): Promise<void> {
    try {
      await this.gateway.listen(this.deps.port)
      this.deps.log(`mcp gateway: listening on ${this.gateway.origin}`)
      // Servers held as probing until now get asked on the next state build.
      this.deps.onChange()
    } catch (error) {
      this.gatewayError = noticeOf(error)
      this.deps.log(`mcp gateway: ${(error as Error).message}`)
    }
    const idle = Object.keys(this.file.packages).filter((name) => this.dropIdle(name))
    if (idle.length > 0) this.save()
    for (const [name, record] of Object.entries(this.file.packages)) if (record.removed !== true && record.installs.length === 0) void this.install(name).catch(() => {})
    this.ownCurrent()
    // After the newer versions: one installed anew needs no copy of the old.
    this.installs.restoreLost()
    this.ownTimer ??= setInterval(() => this.ownCurrent(), AVAILABLE_MS)
    this.ownTimer.unref()
    await this.readImports()
  }

  async close(): Promise<void> {
    clearInterval(this.ownTimer)
    this.ownTimer = undefined
    await Promise.all([this.gateway.close(), this.deps.browser?.host.close()])
  }

  /** The sites of the project's browser on this machine that keep something (BTN-2704). */
  async browserSites(project: string): Promise<SiteRow[]> {
    return (await this.deps.browser?.host.sites(project)) ?? []
  }

  /** Signs the project's browser on this machine out of the sites (BTN-2704). */
  async signOutBrowser(project: string, what: SignOut): Promise<void> {
    await this.deps.browser?.host.signOut(project, what)
  }

  /** The picture of a session's tab in this machine's browser and a person's input into it (BTN-2208). */
  async watchTab(tab: TabTarget, sink: TabSink, cast?: Cast): Promise<TabChannel> {
    if (this.deps.browser === undefined) throw fail('browser.noTab', { name: tab.name })
    return this.deps.browser.host.watch(tab, tab.name, sink, cast)
  }

  /** Where a file is that a session's tab was given (BTN-2211). */
  tabDownloads(): TabDownload[] {
    return this.deps.browser?.host.downloads() ?? []
  }

  async actDownload(project: string, chat: string, id: string, act: DownloadAct): Promise<void> {
    if (this.deps.browser === undefined) throw fail('browser.fileGone', {})
    await this.deps.browser.host.actDownload(project, chat, id, act)
  }

  async tabDownload(project: string, chat: string, id: string): Promise<{ path: string; name: string }> {
    if (this.deps.browser === undefined) throw fail('browser.fileGone', {})
    return this.deps.browser.host.download(project, chat, id)
  }

  /** Opens a page file of the session's folder in this machine's browser (BTN-2211); the tab's name. */
  async showFile(tab: TabTarget, file: string): Promise<string> {
    if (this.deps.browser === undefined) throw fail('browser.noEngine', {})
    return this.deps.browser.host.show(tab, file)
  }

  /** Of the files a chat session's message names, those it could open in a tab and does not show (BTN-2574). */
  async unshownPages(sessionId: string, files: readonly string[]): Promise<UnshownPage[]> {
    return (await this.deps.browser?.unshown?.(sessionId, files)) ?? []
  }

  /** Opens a tab for the person in this machine's browser (BTN-2221), or in their desktop app; `file` — a page file instead of `url`. The tab's name. */
  async openTab(tab: TabTarget, url: string | null, into?: IntoApp, file?: string): Promise<string> {
    if (this.deps.browser === undefined) throw fail('browser.noEngine', {})
    const { app, host } = this.deps.browser
    if (app !== undefined) return app.open(tab, url, into, file)
    return host.openFor(tab, file === undefined ? url : await host.personAddress(tab, file))
  }

  /** Closes a tab for the person in this machine's browser (BTN-2390). */
  async closeTab(tab: TabTarget): Promise<void> {
    await this.deps.browser?.host.closeFor(tab)
  }

  /** Calls to tabs in the desktop app go by `ask` from now on (BTN-2365). */
  appsThrough(ask: BrowserRoadDeps['app']): void {
    this.deps.browser?.app?.through(ask)
  }

  /** The person takes a tab of this machine into their desktop app. */
  async moveTab(tab: TabTarget, app: string): Promise<void> {
    if (this.deps.browser?.app === undefined) throw fail('browser.noTab', { name: tab.name })
    await this.deps.browser.app.move(tab, app)
  }

  /** Answers a tunnel to this machine's `localhost`; without a browser it ends at once. */
  serveLocal(tunnel: Duplex): void {
    if (this.deps.browser?.app === undefined) tunnel.destroy()
    else this.deps.browser.app.local(tunnel)
  }

  installBrowser(): void {
    this.deps.browser?.host.want(true)
  }

  /** Starts the project's browser ahead of a file the person may open (BTN-2476). */
  warmBrowser(project: string): void {
    this.deps.browser?.host.warm(project)
  }

  /** What this machine's browsers wait for a person's yes to (BTN-2209). */
  browserConsents(): ConsentCard[] {
    return this.deps.browser?.host.consents.cards() ?? []
  }

  answerConsent(id: string, answer: ConsentAnswer): void {
    if (this.deps.browser === undefined) throw fail('browser.consentGone', {})
    this.deps.browser.host.consents.answer(id, answer)
  }

  /**
   * A newer plugin in Even Keel's own marketplace becomes its package's current install by itself — the built-in one
   * (BTN-1332) and every other installed and not removed (BTN-1400): they are a part of Even Keel, so a new version of
   * Even Keel brings them without Update. One turned off in a project is updated all the same. Pinned tasks keep
   * theirs; a machine elsewhere follows the hub's installs instead.
   */
  private ownCurrent(): void {
    if (this.deps.hub === false) return
    const own = ownMarketplace(this.deps.ownDir)
    if (own === undefined) return
    for (const [name, record] of Object.entries(this.file.packages)) {
      const install = current(record)
      if (record.plugin?.marketplace !== own || record.removed === true || install === undefined || this.installs.installing.has(name)) continue
      const offer = pluginOffer(this.deps.globalDir, record.plugin.name, own, this.local)
      if (offer === undefined || !isNewer(offer.version, install.version)) continue
      this.deps.log(`packages: ${name} ${offer.version} in Even Keel's marketplace replaces ${install.version ?? install.id}`)
      void this.installs.installNew(name).catch(() => {})
    }
  }

  /** The machine's gateway takes the servers holding keys and the tasks server from the hub from now on (BTN-990). */
  throughHub(hub: GatewayHub): void {
    this.gateway.throughHub(hub)
  }

  /** The hub publishes only route names to machines, never the resolved targets containing its keys. */
  hubServers(): string[] {
    return hubRoutes(this.file, this.deps, Object.keys(this.deps.repos)).routes
  }

  /** The hub's catalog for a machine elsewhere serving `projects` (BTN-1299); `hubRoutes` — the hub's `hubServers()`. */
  catalogFor(projects: string[], hubRoutes: readonly string[]): CatalogBrief {
    return catalogFor(this.file, projects, hubRoutes)
  }

  /**
   * A machine elsewhere follows the hub's catalog from its brief (BTN-1299): the hub's packages and its projects' sets
   * replace its own, and the hub's installs it lacks are installed here under their ids.
   */
  follow(catalog: CatalogBrief): void {
    const before = JSON.stringify(this.file)
    const missing = followCatalog(this.file, catalog, this.builtIn)
    this.installs.follow(new Map(Object.entries(catalog.packages).flatMap(([name, record]) => {
      const install = current(record)
      return install === undefined ? [] : [[name, install] as const]
    })))
    this.prune()
    if (JSON.stringify(this.file) !== before) this.save()
    for (const { name } of missing) this.installs.materialize(name)
  }

  /** The projects of the config changed: the repositories are read for servers anew. */
  async projectsChanged(): Promise<void> {
    await this.readImports()
  }

  /** The catalog's packages, and Even Keel's own plugins it lacks as rows that are off (BTN-2223): only the view has those. */
  view(): PackagesView {
    const offered = this.offered()
    const names = new Set(offered.map((each) => each.name))
    const listed = Object.entries(this.file.packages).filter(([name]) => !names.has(name))
    const packages: PackageView[] = listed.map(([name, record]) => {
      const install = current(record)
      const offer = record.plugin === undefined || record.removed === true ? undefined : this.offerOf(name, record.plugin)
      return {
        name,
        kind: record.kind,
        // A current install whose files are gone here is installed anew by the row's Install (BTN-1542).
        installed: install !== undefined && !this.installs.lostHere(name, install),
        version: install?.version ?? null,
        latest: install !== undefined && offer !== undefined && isNewer(offer.version, install.version) ? offer.version : null,
        fetched: offer?.fetched ?? null,
        installing: this.installs.installing.has(name),
        error: this.installs.errors.get(name) ?? null,
        note: this.notes.get(name) ?? null,
        default: record.default,
        settings: pageSettings(packageSettings(record)),
        servers: Object.keys(install?.servers ?? {}),
        unpinned: Object.entries(install?.servers ?? {}).filter(([, server]) => server.npm === null && typeof server.entry.command === 'string').map(([server]) => server),
        scripts: Object.values(install?.servers ?? {}).some((server) => server.npm !== null) ? record.scripts === true : null,
        extras: install?.extras ?? false,
        removed: record.removed === true,
        builtIn: name === this.builtIn,
      }
    })
    const cells = Object.fromEntries(offered.map((each) => [each.name, offeredCell()]))
    const projects = Object.fromEntries(
      Object.keys(this.deps.repos).map((project) => {
        const found = this.check(project)
        return [project, { ...found, cells: { ...found.cells, ...cells } }]
      }),
    )
    const { marketplace } = this.marketplaces()
    return { gateway: this.gatewayError, packages: [...packages, ...offered.map(offeredView)], projects, keys: this.keys(), available: this.available(), marketplace, imports: this.imports }
  }

  /** Even Keel's own plugins the catalog lacks; none on a machine elsewhere, which follows the hub's catalog. */
  private offered(): OwnPlugin[] {
    return this.deps.hub === false ? [] : offeredPlugins(this.file, this.marketplaces().own)
  }

  /** Whether the package is a plugin of Even Keel's own marketplace, installed only while it is on somewhere. */
  private isOwn(name: string): boolean {
    return this.deps.hub !== false && this.marketplaces().own.some((each) => each.name === name)
  }

  /** An own package with no install that is on nowhere any more leaves the catalog: its row is the marketplace's again. */
  private dropIdle(name: string): boolean {
    if (!this.isOwn(name) || this.installs.installing.has(name) || !dropIdle(this.file, name)) return false
    this.forgetOutcome(name)
    return true
  }

  private forgetOutcome(name: string): void {
    this.installs.errors.delete(name)
    this.notes.delete(name)
  }

  /** After a switch of a package in the catalog: an own one turned on without an install gets it, one off everywhere goes. */
  private switched(name: string, on: boolean): void {
    const record = this.file.packages[name]
    if (on && record?.installs.length === 0 && this.isOwn(name) && !this.installs.installing.has(name)) void this.install(name).catch(() => {})
    if (!on) this.dropIdle(name)
    this.save()
  }

  /** The marketplaces' plugins not in the catalog. */
  private available(): PackagesView['available'] {
    return this.marketplaces().list.filter((each) => {
      const known = this.file.packages[pluginKey(each.plugin, each.marketplace)]
      return known === undefined || known.removed === true
    })
  }

  /** Even Keel's checkout. */
  private get local(): string[] {
    return [this.deps.ownDir]
  }

  /** The marketplaces' plugins and whether Claude Code knows Even Keel's own; the files are read again at most once a minute. */
  private marketplaces(): NonNullable<Packages['plugins']> {
    if (this.plugins === undefined || Date.now() - this.plugins.at > AVAILABLE_MS) {
      const name = ownMarketplace(this.deps.ownDir)
      const marketplace = name === undefined ? null : { name, dir: this.deps.ownDir, known: knowsMarketplace(this.deps.globalDir, name) }
      this.plugins = { at: Date.now(), list: availablePlugins(this.deps.globalDir, this.local), own: ownPlugins(this.deps.globalDir, this.deps.ownDir), marketplace }
    }
    return this.plugins
  }

  /** Even Keel's own marketplace into Claude Code, for the sessions started by hand; chain sessions do without it. */
  async addMarketplace(): Promise<void> {
    const name = ownMarketplace(this.deps.ownDir)
    if (name === undefined) throw fail('packages.noOwnMarketplace', { dir: this.deps.ownDir })
    try {
      await this.deps.addMarketplace(this.deps.ownDir)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw fail('packages.marketplaceCliMissing', {}, {}, { cause: error })
      throw fail('packages.marketplaceAdd', { marketplace: name }, { detail: (error as Error).message }, { cause: error })
    }
    this.deps.log(`packages: the marketplace ${name} added to Claude Code from ${this.deps.ownDir}`)
    this.plugins = undefined
    this.offers = undefined
    this.deps.onChange()
  }

  /** What the plugin's marketplace holds now; read again at most once a minute, or after an update fetched it. */
  private offerOf(name: string, plugin: { name: string; marketplace: string }): Offer {
    if (this.offers === undefined || Date.now() - this.offers.at > AVAILABLE_MS) this.offers = { at: Date.now(), byName: new Map() }
    if (!this.offers.byName.has(name)) this.offers.byName.set(name, pluginOffer(this.deps.globalDir, plugin.name, plugin.marketplace, this.local))
    return this.offers.byName.get(name)
  }

  /**
   * Every pool variable a package reads: sessions do not get them in their environment. Read once a synchronous run
   * (BTN-2158): each agent's environment asks for them; a change saved in the run reads them anew.
   */
  keyNames(): readonly string[] {
    return this.runs.of('keyNames', () => this.keys().map((key) => key.name))
  }

  /** Whether a package the project's sessions get brings the server; `own` — a chat's own choice over the project's set. */
  bringsServer(project: string, server: string, own: OwnPackages = {}): boolean {
    return bringsServer(this.file, project, server, own)
  }

  /**
   * A new project whose tracker Even Keel's tasks server serves gets it on (BTN-1028): the catalog's package of the
   * `tasks` plugin, else another one that brings the server, else the plugin added from the checkout's marketplace and
   * installed in the background. An ordinary package: the user turns it off or removes it like any other. `tracker` —
   * the hub's own word on it: the hub's brief names the new project only later (EKR-195). A tracker known vouches for
   * the project, so the set is written without the repositories' check: on the hub's own machine they are the brief's
   * copy of the config, which has no new project yet either (EKR-199).
   */
  turnOnTasks(project: string, tracker = this.deps.tracker(project)): void {
    if (tracker === undefined) {
      this.deps.log(`packages: no tracker MCP server known for the new project ${project}; it gets no ${TASKS_SERVER} server`)
      return
    }
    if (tracker.server !== TASKS_SERVER && tracker.also !== TASKS_SERVER) return
    if (this.bringsServer(project, TASKS_SERVER)) return
    const plugin = ownPackage(this.deps.ownDir, TASKS_PLUGIN)
    const live = Object.entries(this.file.packages).filter(([, record]) => record.removed !== true)
    const known = live.find(([name]) => name === plugin)?.[0] ?? live.find(([, record]) => current(record)?.servers[TASKS_SERVER] !== undefined)?.[0]
    try {
      if (known !== undefined) this.setChoice(project, known, 'on')
      else if (plugin !== undefined) this.addPluginTo(TASKS_PLUGIN, ownMarketplace(this.deps.ownDir)!, project)
      else this.deps.log(`packages: no ${TASKS_PLUGIN} plugin in ${this.deps.ownDir}; the new project ${project} gets no ${TASKS_SERVER} server`)
    } catch (error) {
      // The project is written already: it stays, and the page's tracker buttons offer the package as for any project.
      this.deps.log(`packages: ${TASKS_PLUGIN} not turned on for the new project ${project}: ${(error as Error).message}`)
    }
  }

  /** The tracker's MCP server the project's sessions need and no package brings (`noTrackerMcp`); `undefined` — none missing. */
  trackerMissing(project: string): string | undefined {
    const missing = this.check(project).problems.find((problem) => problem.kind === 'noTrackerMcp')
    return missing?.kind === 'noTrackerMcp' ? missing.server : undefined
  }

  /** The enabled packages of the project that only the user can make ready: not installed, failed to install or lacking a key. */
  unready(project: string): string[] {
    const cells = Object.entries(this.check(project).cells)
    return cells.filter(([, cell]) => cell.enabled && cell.problems.some((problem) => NEEDS_USER.has(problem.kind))).map(([name]) => name)
  }

  /** The enabled packages of the project being installed right now: a new project's window waits for them (BTN-1048). */
  installingOf(project: string): string[] {
    return Object.entries(this.check(project).cells).filter(([name, cell]) => cell.enabled && this.installs.installing.has(name)).map(([name]) => name)
  }

  /**
   * The stdio servers of the packages turned on in the project that this machine's gateway starts: not the hub's own
   * (BTN-990), each with the machine's own command where the hub names one (BTN-994).
   */
  localStdio(project: string): StdioServer[] {
    const hub = new Set(this.deps.hubServers?.() ?? [])
    return Object.entries(this.check(project).cells).flatMap(([name, cell]) => {
      const install = cell.enabled ? current(this.file.packages[name]!) : undefined
      if (install === undefined) return []
      return Object.keys(install.servers).flatMap((server) => {
        const target = hub.has(routeOf(project, name, install.id, server)) ? null : this.target({ project, name, install: install.id, server })
        const stdio = target === null || hubOwned(target) ? undefined : stdioOf(name, server, target.entry)
        return stdio === undefined ? [] : [stdio]
      })
    })
  }

  /** The chain waits while the project's set has a problem that holds it. */
  blocked(project: string): boolean {
    return this.gatewayError !== null || this.check(project).blocked
  }

  /** What holds the project's sessions while `blocked`, for a hub that does not see this machine's set (BTN-1524). */
  held(project: string): PackagesHeld | undefined {
    if (!this.blocked(project)) return undefined
    return { ...(this.gatewayError !== null && { gateway: true as const }), packages: heldPackages(this.check(project)) }
  }

  /**
   * What a session of the task gets on the agent. The pin follows the set it starts with (BTN-706): a package the project
   * turned on since joins on its current install, one turned off leaves, and an install no pin holds any more goes.
   * A pin on an install whose
   * files are gone here moves to the current one; a session whose install is lost does not start (BTN-1542): Claude
   * would run without the plugin and nobody would know, Codex fails on its missing `plugin.json`.
   */
  startOf(project: string, task: string, agent: string): Pick<SessionStart, 'mcp' | 'spare' | 'plugins'> {
    const moved = this.unpinLost(project, task)
    const found = sessionPackages(this.file, project, task, this.places(project, agent), readsFileMemory(agent))
    if (moved || !this.pins.same(project, task, found.installs)) {
      this.pins.set(project, task, found.installs)
      this.prune()
      this.save()
    }
    this.ready(project, found.installs)
    return { mcp: found.mcp, spare: found.spare, plugins: found.plugins }
  }

  private places(project: string, agent: string): LaunchPlaces {
    return { gateway: this.gateway.origin, cache: this.deps.cache, projectId: project, builtIn: this.builtIn, asks: asksThroughTasks(agent) }
  }

  /**
   * What a live session of the task, or with `own` of a project chat, is to work with now (BTN-2319): on the installs
   * its `holder` is pinned to, a package turned on since on its current one. Only reads.
   */
  setNow(project: string, holder: string, agent: string, own?: OwnPackages): SessionPackages {
    const chat = own !== undefined
    return sessionPackages(this.file, project, chat ? null : holder, this.places(project, agent), readsFileMemory(agent), own, chat ? holder : null, holder)
  }

  /**
   * The live session takes `installs` of `setNow`; throws as `startOf` for lost files. The pins it has stay: its process
   * still reads the plugin folders it was started with (EKR-215). Its next start pins anew.
   */
  joinSet(project: string, holder: string, installs: Record<string, string>): void {
    this.ready(project, installs)
    const held = { ...this.pins.of(project, holder), ...installs }
    if (this.pins.same(project, holder, held)) return
    this.pins.set(project, holder, held)
    this.save()
  }

  /** `LiveSet.announce` of the gateway: `false` — one of the servers has no stream to tell the session by. */
  announce(project: string, holder: string, name: string, servers: readonly string[]): boolean {
    return this.gateway.live!.announce(project, holder, name, servers)
  }

  /** Of the set's packages those on for the chat alone whose servers do not answer: the project's cells know nothing of them. */
  failing(project: string, { installs, servers }: Pick<SessionPackages, 'installs' | 'servers'>): string[] {
    return Object.entries(installs)
      .filter(([name, id]) => !enabledIn(this.file, project, name) && servers[name]!.some((server) => this.probes.result(project, name, id, server.name) === false))
      .map(([name]) => name)
  }

  /**
   * What a project chat's session gets (BTN-1694): the project's set as a chain session's, always on the current
   * installs. Only worked out: the start it goes into holds them with `holdChat`, since a message that goes into the
   * live session leaves it on the installs it has. `own` — the chat's own choice over the set (BTN-1696); a package not in the catalog any more is simply not there.
   * The chat's id goes into the logbook's address (BTN-1890).
   */
  chatStartOf(project: string, chat: string, agent: string, own: OwnPackages = {}): Pick<SessionStart, 'mcp' | 'spare' | 'plugins'> {
    const found = sessionPackages(this.file, project, null, this.places(project, agent), readsFileMemory(agent), own, chat)
    this.ready(project, found.installs)
    return { mcp: found.mcp, spare: found.spare, plugins: found.plugins }
  }

  /**
   * The chat's session starts on the installs `chatStartOf` names now: pinned under the chat's id, they stay while the
   * chat lives (EKR-215). A `--bg` process that comes up again takes the flags it was started with, so the addresses of
   * its servers never change.
   */
  holdChat(project: string, chat: string, own: OwnPackages = {}): void {
    const installs = installsFor(this.file, project, null, this.builtIn, own)
    if (this.pins.same(project, chat, installs)) return
    this.pins.set(project, chat, installs)
    this.prune()
    this.save()
  }

  /** The chat's session is stopped: its next start takes the installs current then. */
  releaseChat(chat: string): void {
    this.pins.releaseChat(chat)
  }

  /** Throws for an install whose files are gone here; writes a plugin's marketplace on its first session. */
  private ready(project: string, installs: Record<string, string>): void {
    for (const [name, id] of Object.entries(installs)) {
      const record = this.file.packages[name]!
      const install = record.installs.find((each) => each.id === id)!
      const lost = this.installs.lostIn(project, name, install)
      if (lost !== undefined) {
        const params = { name, version: install.version ?? id }
        throw lost.marketplace === undefined ? fail('packages.lost', params) : fail('packages.lostMarketplace', { ...params, marketplace: lost.marketplace })
      }
      if (record.plugin !== undefined) ensureMarketplace(this.deps.cache, name, id, record.plugin.name)
    }
  }

  /** The names of the packages the task's or the chat's pin holds: right after a start, the set it got. */
  pinnedNames(project: string, holder: string): string[] {
    return Object.keys(this.pins.of(project, holder) ?? {})
  }

  /** The path of a live session's server (`LiveSet`): on the route's install, or the current one when that is gone. */
  private livePath({ project, name, install, server }: LiveRoute): string | null {
    const record = this.file.packages[name]
    if (record === undefined) return null
    const found = [record.installs.find((each) => each.id === install), current(record)].find((each) => each?.servers[server] !== undefined)
    return found === undefined ? null : routeOf(project, name, found.id, server)
  }

  /** Whether a session's `plugins` bring the built-in one, whose hooks ask for the chat's mail mid-turn. */
  bringsMail(plugins: SessionPlugin[] | undefined): boolean {
    return this.builtIn !== undefined && plugins?.some((each) => each.package === this.builtIn) === true
  }

  /** Whether the task's session started with the built-in plugin, by the pin its last start left (BTN-1506). */
  pinsMail(project: string, task: string): boolean {
    return this.builtIn !== undefined && this.pins.of(project, task)?.[this.builtIn] !== undefined
  }

  /** Whether a project chat starts with the built-in plugin: it is in every project's set while it has an install. */
  chatsMail(): boolean {
    const record = this.builtIn === undefined ? undefined : this.file.packages[this.builtIn]
    return record?.plugin !== undefined && record.removed !== true && current(record) !== undefined
  }

  /**
   * `enabledPlugins: false` for every plugin the settings files enable and the task's set does not bring; `task` null —
   * a project chat's (`chatStartOf`), with its `own` choice.
   */
  otherPlugins(project: string, task: string | null, settings: (Record<string, unknown> | undefined)[], own: OwnPackages = {}): Record<string, false> {
    const set = Object.keys(installsFor(this.file, project, task, this.builtIn, own)).flatMap((name) => {
      const plugin = this.file.packages[name]?.plugin
      return plugin === undefined ? [] : [pluginKey(plugin.name, plugin.marketplace)]
    })
    return otherPlugins(settings, set)
  }

  /**
   * The plugin folders a session of the task gets, on its pinned installs; `task` null — a project chat's, on the
   * current ones and its `own` choice, as `chatStartOf` (BTN-1716). Only reads: the chat's `/` menu (BTN-1695).
   */
  pluginFolders(project: string, task: string | null, own: OwnPackages = {}): { plugin: string; dir: string }[] {
    return Object.entries(installsFor(this.file, project, task, this.builtIn, own)).flatMap(([name, id]) => {
      const plugin = this.file.packages[name]?.plugin
      return plugin === undefined ? [] : [{ plugin: plugin.name, dir: pluginDir(this.deps.cache, name, id) }]
    })
  }

  /** The plugins and servers the project's sessions get from its set now. */
  reach(project: string): SessionReach {
    return sessionReach(this.file, project)
  }

  serverOwners(project: string): Record<string, { pkg: string; server: string }> {
    return serverOwners(this.file, project)
  }

  /** By task, the installs the project's tasks are pinned to here: a machine elsewhere tells its hub (BTN-1992). */
  pinsOf(project: string): Record<string, Record<string, string>> {
    return this.pins.ofProject(project)
  }

  /** The hub takes a machine elsewhere's pins of `theirs`, the tasks the hub gives it (`Pins.holdElsewhere`, BTN-1992). */
  holdElsewhere(pins: Record<string, Record<string, Record<string, string>>>, theirs: readonly { project: string; task: string }[]): void {
    this.pins.holdElsewhere(pins, theirs)
  }

  /** The task is done: its pins go, and with them the installs nothing holds any more. */
  release(project: string, task: string): void {
    this.pins.release(project, task)
  }

  /** The pins of the tasks `dropped` names go, as after Done (`Pins.releaseDropped`, BTN-1994). */
  releaseDropped(dropped: (project: string, task: string) => boolean): void {
    this.pins.releaseDropped(dropped)
  }

  /** The task's pins on installs whose files are gone here and that are not current go: it takes the current ones. */
  private unpinLost(project: string, task: string): boolean {
    const pinned = this.pins.of(project, task)
    let moved = false
    for (const [name, id] of Object.entries(pinned ?? {})) {
      const record = this.file.packages[name]
      const install = record?.installs.find((each) => each.id === id)
      const now = record === undefined ? undefined : current(record)
      if (install === undefined || now === undefined || now.id === id || this.installs.lostIn(project, name, install) === undefined) continue
      delete pinned![name]
      moved = true
      this.deps.log(`packages: ${task} was pinned to ${name} ${id}, whose files are gone: moved to ${now.id}`)
    }
    return moved
  }

  async install(name: string): Promise<void> {
    const record = this.recordOf(name)
    let install: PackageInstall | null
    try {
      install = await this.installs.installNew(name)
    } catch (error) {
      if (this.dropIdle(name)) this.save()
      throw error
    }
    const now = this.file.packages[name]
    if (install === null || (now?.removed !== true && now?.installs.includes(install))) return
    // Removed while it was being installed: its files go, and one turned on again since is installed for itself.
    rmSync(join(this.deps.cache, name, install.id), { recursive: true, force: true })
    record.installs = record.installs.filter((each) => each.id !== install.id)
    this.prune()
    this.save()
    if (now !== undefined && now.removed !== true && now.installs.length === 0) await this.install(name)
  }

  /** A new install next to the current one when the plugin's or a server's version changed; the page shows which. */
  async update(name: string): Promise<void> {
    const record = this.recordOf(name)
    if (record.plugin !== undefined) {
      const place = locatePlugin(this.deps.globalDir, record.plugin.name, record.plugin.marketplace, this.local)
      if (FETCHED.has(place.kind)) {
        try {
          await this.deps.updateMarketplace(record.plugin.marketplace)
        } catch (error) {
          throw fail('packages.marketplaceUpdate', { marketplace: record.plugin.marketplace }, { detail: (error as Error).message }, { cause: error })
        }
        this.offers = undefined
      }
    }
    const install = await this.installs.installNew(name)
    const changed = install === null ? 0 : (this.installs.changedDependencies.get(name) ?? 0)
    const version = install?.version ?? install?.id ?? ''
    this.notes.set(
      name,
      install === null ? notice('packages.upToDate', { name }) : changed > 0 ? notice('packages.updatedDependencies', { name, version, changed }) : notice('packages.updated', { name, version }),
    )
    this.deps.onChange()
  }

  /**
   * Check all of the catalog: every fetched marketplace of an installed plugin is fetched again, once each, and the
   * page shows the newer versions; nothing is installed — that is Update. Every marketplace is tried, the first failure thrown.
   */
  async checkAll(): Promise<void> {
    const fetched = new Set<string>()
    for (const [name, record] of Object.entries(this.file.packages)) {
      if (record.plugin === undefined || record.removed === true || current(record) === undefined) continue
      try {
        if (FETCHED.has(locatePlugin(this.deps.globalDir, record.plugin.name, record.plugin.marketplace, this.local).kind)) fetched.add(record.plugin.marketplace)
      } catch {
        this.deps.log(`packages: ${name}: its marketplace is not found, not checked`)
      }
    }
    let first: unknown
    for (const marketplace of fetched) {
      try {
        await this.deps.updateMarketplace(marketplace)
      } catch (error) {
        this.deps.log(`packages: the marketplace ${marketplace} not fetched: ${(error as Error).message}`)
        first ??= fail('packages.marketplaceUpdate', { marketplace }, { detail: (error as Error).message }, { cause: error })
      }
    }
    this.plugins = undefined
    this.offers = undefined
    this.deps.onChange()
    if (first !== undefined) throw first
  }

  remove(name: string): void {
    this.notBuiltIn(name)
    this.recordOf(name).removed = true
    forgetChoices(this.file, name)
    this.forgetOutcome(name)
    this.prune()
    this.save()
  }

  /** On in every project, or only in `project`. */
  addPlugin(plugin: string, marketplace: string, project?: string): void {
    this.projectKnown(project)
    this.addPluginTo(plugin, marketplace, project)
  }

  private addPluginTo(plugin: string, marketplace: string, project?: string): void {
    const name = pluginKey(plugin, marketplace)
    const known = this.file.packages[name]
    if (known !== undefined && known.removed !== true) throw fail('packages.exists', { name })
    locatePlugin(this.deps.globalDir, plugin, marketplace, this.local)
    this.file.packages[name] = { kind: 'plugin', plugin: { name: plugin, marketplace }, default: project === undefined, settings: {}, installs: known?.installs ?? [] }
    this.installAdded(name, project)
  }

  addServer(name: string, entry: ServerEntry, project?: string): void {
    this.projectKnown(project)
    if (!SERVER_NAME.test(name)) throw fail('packages.badName', { name })
    if (typeof entry.command !== 'string' && typeof entry.url !== 'string') throw fail('packages.badServer', { name })
    const known = this.file.packages[name]
    if (known !== undefined && known.removed !== true) throw fail('packages.exists', { name })
    this.file.packages[name] = { kind: 'mcp', server: entry, default: false, settings: {}, installs: known?.installs ?? [] }
    this.installAdded(name, project)
  }

  /** The install starts before the page is told: a new package shows as installing, not as not installed for a moment. */
  private installAdded(name: string, project?: string): void {
    void this.install(name).catch(() => {})
    if (project !== undefined) this.writeChoice(project, name, 'on')
    this.save()
  }

  /** The servers of the repository's committed `.mcp.json` join the catalog, on for that project only. */
  importRepo(project: string): void {
    this.projectKnown(project)
    const servers = serversIn(readJson(join(this.deps.repos[project]!, '.mcp.json')))
    for (const [name, entry] of Object.entries(servers)) {
      if (this.imports[project]?.includes(name) && typeof entry === 'object' && entry !== null) this.addServer(name, entry as ServerEntry, project)
    }
    this.imports = { ...this.imports, [project]: [] }
    this.deps.onChange()
  }

  choose(project: string, name: string, choice: 'on' | 'off' | null): void {
    this.projectKnown(project)
    this.setChoice(project, name, choice)
  }

  /** An own plugin the catalog lacks is added and installed by its first switch on (BTN-2223); it is off already otherwise. */
  private setChoice(project: string, name: string, choice: 'on' | 'off' | null): void {
    this.notBuiltIn(name)
    const own = this.offered().find((each) => each.name === name)
    if (own !== undefined) {
      if (choice === 'on') this.addPluginTo(own.plugin, own.marketplace, project)
      return
    }
    this.recordOf(name)
    this.writeChoice(project, name, choice)
    this.switched(name, choice === 'on')
  }

  private writeChoice(project: string, name: string, choice: 'on' | 'off' | null): void {
    const set = (this.file.projects[project] ??= { on: [], off: [], settings: {} })
    set.on = set.on.filter((each) => each !== name)
    set.off = set.off.filter((each) => each !== name)
    if (choice !== null) set[choice].push(name)
  }

  /** On in every project that does not turn it off, or not; an own plugin the catalog lacks is added as `setChoice` does. */
  setDefault(name: string, on: boolean): void {
    this.notBuiltIn(name)
    const own = this.offered().find((each) => each.name === name)
    if (own !== undefined) {
      if (on) this.addPluginTo(own.plugin, own.marketplace)
      return
    }
    this.recordOf(name).default = on
    this.switched(name, on)
  }

  /** npm runs the install scripts of the package's pinned servers from its next install on; the current one stays. */
  setScripts(name: string, on: boolean): void {
    const record = this.recordOf(name)
    if (on) record.scripts = true
    else delete record.scripts
    this.notes.delete(name)
    this.save()
  }

  /** A setting of the package, for every project (`project` undefined) or one; `null` — back to the package's value. */
  setSetting(name: string, key: string, value: string | null, project?: string): void {
    this.projectKnown(project)
    const record = this.recordOf(name)
    if (project === undefined) {
      if (value === null || value === defaultsOf(record)[key]) delete record.settings[key]
      else record.settings[key] = value
    } else {
      const set = (this.file.projects[project] ??= { on: [], off: [], settings: {} })
      const own = (set.settings[name] ??= {})
      if (value === null || value === packageSettings(record)[key]) delete own[key]
      else own[key] = value
      if (Object.keys(own).length === 0) delete set.settings[name]
    }
    this.probes.forget(name)
    this.save()
  }

  /** Into Even Keel's `.env` and the running service: the gateway uses it at once, a tracker adapter once the watch of `.env` applies it. */
  setKey(name: string, value: string): void {
    if (!this.keys().some((key) => key.name === name)) throw fail('packages.unknownKey', { name })
    let text = ''
    try {
      text = readFileSync(this.deps.envFile, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    writeFileSync(this.deps.envFile, upsertEnv(text, name, value))
    process.env[name] = value
    for (const record of Object.keys(this.file.packages)) this.probes.forget(record)
    this.deps.onChange()
  }

  /**
   * The profiles changed, or a chain started or resumed (BTN-1518): a server that failed is asked again at once, not
   * after its backoff.
   */
  retryProbes(): void {
    this.probes.retry()
  }

  /** Runs one pass of reads, such as one computation of the machine's facts: each project's set is checked once in it. */
  pass<T>(body: () => T): T {
    return this.checks.run(body)
  }

  private check(project: string): ProjectPackages {
    return this.checks.of(project, () => this.checkNow(project))
  }

  private checkNow(project: string): ProjectPackages {
    let pool: NodeJS.ProcessEnv | undefined
    const view = projectPackages({
      file: this.file,
      project,
      agent: this.deps.agentOf(project),
      installing: this.installs.installing,
      errors: this.installs.errors,
      lost: (name, install) => this.installs.lostIn(project, name, install),
      keys: (server, entry, name, install) => {
        const route = routeOf(project, name, install, server)
        if (this.deps.hubServers?.().includes(route)) return { values: {}, env: {}, missing: this.deps.hubMissing?.()[route] ?? [], names: [] }
        return keysOf(server, this.deps.oauth?.(project, server, entry.url) ? withoutAuthorization(entry) : entry, this.deps.rules, (pool ??= this.deps.poolOf(project)))
      },
      probe: (name, install, server) => this.probes.result(project, name, install, server),
      tracker: this.deps.tracker(project),
      browser: () => {
        this.deps.browser?.host.want()
        return this.deps.browser?.host.problem()
      },
    })
    return this.gatewayError === null ? view : { ...view, blocked: true }
  }

  private keys(): KeyView[] {
    const keys = new Map<string, Set<string>>()
    // A tracker's variables are its profiles' (BTN-200), set on the "Access" tab, not here.
    const trackers = new Set([...this.deps.rules.trackers.flatMap((tracker) => tracker.variables), ...Object.values(this.deps.rules.aliases)])
    for (const [name, record] of Object.entries(this.file.packages)) {
      if (record.removed === true) continue
      for (const [server, { entry }] of Object.entries(current(record)?.servers ?? {})) {
        for (const key of keysOf(server, entry, this.deps.rules, process.env).names) if (!trackers.has(key)) keys.set(key, (keys.get(key) ?? new Set()).add(name))
      }
    }
    return [...keys].map(([name, packages]) => ({ name, set: Boolean(process.env[name]), packages: [...packages] })).sort((a, b) => a.name.localeCompare(b.name))
  }

  /** The install the route names, with the project's settings and the pool's keys in its entry. */
  private target(route: { project: string; name: string; install: string; server: string }): GatewayTarget | null {
    return packageTarget(this.file, this.deps, route)
  }

  /** Old installs nothing pins lose their files; a removed package goes once none of its installs is pinned. */
  private prune(): void {
    for (const { name, id } of unpinned(this.file)) {
      const record = this.file.packages[name]!
      rmSync(join(this.deps.cache, name, id), { recursive: true, force: true })
      record.installs = record.installs.filter((each) => each.id !== id)
    }
    for (const [name, record] of Object.entries(this.file.packages)) {
      if (record.removed === true && record.installs.length === 0) delete this.file.packages[name]
    }
  }

  private async readImports(): Promise<void> {
    this.imports = await repoImports(this.deps.repos, this.file)
    this.deps.onChange()
  }

  private recordOf(name: string) {
    const record = this.file.packages[name]
    if (record === undefined || record.removed === true) throw fail('packages.unknown', { name })
    return record
  }

  /** The built-in package has no switches and no removal: every project has it. */
  private notBuiltIn(name: string): void {
    if (name === this.builtIn) throw fail('packages.builtIn', { name })
  }

  private projectKnown(project: string | undefined): void {
    if (project !== undefined && this.deps.repos[project] === undefined) throw fail('chain.unknownProject', { project })
  }

  private save(): void {
    this.runs.forget()
    savePackages(this.deps.file, this.file)
    this.deps.onChange()
  }
}
