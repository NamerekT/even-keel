import { join } from 'node:path'
import type { Page } from 'playwright-core'
import { fail, notice, NoticeError, type Notice } from '../notice/notice.js'
import { Consents } from './consents.js'
import type { DownloadAct, TabDownload } from './download-list.js'
import { DownloadRecords } from './download-records.js'
import { BrowserEngine, BrowserRefused } from './engine.js'
import { withFiles } from './folder.js'
import { gridOf, type Grid, type GridAsk } from './grid.js'
import { freeName, gateOwner, missing, ownerOf, PROJECT, shutKey, TAB_NAME } from './host-helpers.js'
import { asideLine, AsideTabs, connectUntouched, handOver, takeBack, type AsideHost } from './host-aside.js'
import { actOnDownload, savedDownload } from './host-downloads.js'
import { closedUnder, CUT_SHORT, lostLine, reopened } from './host-kept.js'
import { BrowserLife } from './host-life.js'
import { openAt, openForPerson, restoreTab, type OpenHost } from './host-open.js'
import { fileAddress, personAddress, showFile, unshownPages, type PagesHost } from './host-pages.js'
import { SiteSignIns } from './host-sites.js'
import { IdleSweep } from './host-sweep.js'
import { keepTab, type TabHost, type TabMade } from './host-tab.js'
import { KeptTabs, type KeptTab } from './kept-tabs.js'
import { IDLE_MS, TABS_EACH, type BrowsersDeps, type Caller, type Engine, type Running } from './host-types.js'
import { leftOf, type LeftTab } from './left-tab.js'
import type { Cast } from './mirror-shape.js'
import type { TabChannel, TabSink, TabTarget } from './live.js'
import type { SignOut, SiteRow } from './site-book.js'
import { watchTabOf, type WatchHost } from './host-watch.js'
import type { Motion, MotionAsk } from './motion.js'
import { Patience } from './patience.js'
import { tabLine } from './tab-log.js'
import { SessionFiles } from './session-files.js'
import type { Step } from './steps.js'
import { addressOf, Tab, type Look, type Shot } from './tab.js'
import type { UnshownPage } from './unshown.js'

export { IDLE_MS, TABS_EACH, type BrowsersDeps, type Caller }

const SWEEP_MS = 30_000
/** The turn of a caller's grids; no tab can have this name. */
const GRID = '(grid)'

/**
 * The browsers of this machine (BTN-2207, `docs/browser.md`): one headless Chromium a project, started by the first call
 * or ahead of it (`warm`) and closed once it has stood without a tab. The profile is the project's, a tab is seen only by the task or chat that opened it.
 */
export class Browsers {
  /** What waits for a person's yes in the tabs. */
  readonly consents: Consents
  private readonly records: DownloadRecords
  private readonly unheard: () => void
  private readonly patience: Patience<Tab>
  private readonly engine: Engine
  private readonly pages: SessionFiles
  /** The tabs that are to be there, also with no browser under them (BTN-2592); none of the desktop app's, whose page opens them itself. */
  private readonly kept: KeptTabs
  /** The tabs opened again for the person that their agent has not heard of yet (`shutKey`). */
  private readonly untold = new Set<string>()
  /** The tabs left to the person without the debugger (BTN-2714). */
  private readonly aside = new AsideTabs()
  /** Ends each watch at a stop of the service, before the closing pages would say their tabs were closed. */
  private readonly cuts = new Set<() => void>()
  /** The last call on each tab: calls on one tab go in turn. */
  private readonly turns = new Map<string, Promise<unknown>>()
  private readonly calls = new Map<string, number>()
  /** The tabs the person closed (`shutKey`), for their agent to hear it was them: a browser with no tab left may be gone by then. */
  private readonly shutByPerson = new Set<string>()
  private readonly signIns: SiteSignIns
  private readonly life: BrowserLife
  private readonly idle: IdleSweep
  private timer: NodeJS.Timeout | undefined
  private stopped = false

  constructor(private readonly deps: BrowsersDeps) {
    this.signIns = new SiteSignIns({
      deps,
      now: () => this.now(),
      profileOf: (project) => this.life.profileOf(project),
      known: (project) => this.life.known(project),
      browserOf: (project) => this.life.browserOf(project),
      end: (project, after) => this.life.end(project, after),
      used: (project, browser) => {
        this.life.used(project)
        return this.life.keepCookies(project, browser)
      },
    })
    this.engine = deps.engine ?? new BrowserEngine({ dir: join(deps.dir, 'engine'), env: deps.env, log: deps.log, onChange: deps.onChange })
    this.consents = new Consents({ changed: deps.onChange, log: deps.tabLog ?? deps.log })
    this.records = deps.records ?? new DownloadRecords(deps.dir)
    // Records shared by several are heard by whoever shares them.
    this.unheard = deps.records === undefined ? this.records.onChange(deps.onChange) : () => {}
    this.patience = new Patience(deps.consentWaitMs)
    const own = deps.context === undefined ? deps.dir : undefined
    this.kept = new KeptTabs(own && join(own, 'tabs.json'), deps.log)
    this.pages = new SessionFiles(own && join(own, 'file-sites.json'))
    this.life = new BrowserLife({
      deps,
      engine: this.engine,
      consents: this.consents,
      signIns: this.signIns,
      aside: this.aside,
      stopped: () => this.stopped,
      now: () => this.now(),
      say: (caller, name, event) => this.say(caller, name, event),
    })
    this.idle = new IdleSweep({
      deps,
      life: this.life,
      kept: this.kept,
      aside: this.aside,
      signIns: this.signIns,
      pages: this.pages,
      calls: this.calls,
      now: () => this.now(),
      say: (caller, name, event) => this.say(caller, name, event),
    })
    this.timer = setInterval(() => void this.sweep(), SWEEP_MS).unref()
  }

  /** Brings the engine in the background; `now` — a person asks, so a fresh failure is no reason to wait. */
  want(now = false): void {
    if (!this.stopped) this.engine.want(now)
  }

  problem(): Notice | undefined {
    return this.engine.problem()
  }

  /**
   * Starts the project's browser ahead of a file the person may open (BTN-2476), or keeps the one that runs. It brings no
   * engine, and a failure is only in the log: the press that needs the browser tries again and tells.
   */
  warm(project: string): void {
    if (this.stopped || !PROJECT.test(project) || this.engine.installed() === undefined || this.engine.problem() !== undefined) return
    this.life.used(project)
    this.life.browserOf(project).catch(() => {})
  }

  async open(caller: Caller, name: string, url: string): Promise<string> {
    const address = addressOf(url)
    return openAt(this.openHost, caller, name, async () => address)
  }

  /** Opens a page file of the session's folder; the files beside it work, the way out of its folder does not. */
  openFile(caller: Caller, name: string, file: string): Promise<string> {
    return openAt(this.openHost, caller, name, () => this.fileAddress(caller, file))
  }

  /** The address this machine serves a page file of the session's folder at. */
  fileAddress(caller: Caller, file: string): Promise<string> {
    return fileAddress(this.pagesHost, caller, file)
  }

  /** Of `files`, the page files of the session's folder that no tab of the caller here shows, each with its address; none without a browser on the machine. */
  unshown(caller: Caller, files: readonly string[]): Promise<Array<UnshownPage & { address: string }>> {
    return unshownPages(this.pagesHost, caller, files)
  }

  /** Whether the caller has an open tab of this name here. */
  async has(caller: Caller, name: string): Promise<boolean> {
    const tab = (await this.life.known(caller.project))?.tabs.get(ownerOf(caller))?.get(name)
    return (tab !== undefined && !tab.closed) || this.aside.get(shutKey(caller.project, ownerOf(caller), name)) !== undefined
  }

  /** The caller's tabs that are left to the person. */
  asideOf(caller: Caller): { name: string; lasts: boolean }[] {
    return this.aside.of(caller.project, ownerOf(caller)).map(({ name, lasts }) => ({ name, lasts }))
  }

  /** Leaves a tab to the person, without the debugger, for a sign-in or a captcha (BTN-2714); any call of it takes it back. */
  handOver(caller: Caller, name: string): Promise<void> {
    return this.turn(caller, name, (owner) => handOver(this.asideHost, caller, owner, name))
  }

  private get asideHost(): AsideHost {
    return {
      deps: this.deps,
      records: this.records,
      aside: this.aside,
      shutByPerson: this.shutByPerson,
      known: (project) => this.life.known(project),
      say: (caller, name, event) => this.say(caller, name, event),
      keep: (browser, caller, name, page, more) => this.keep(browser, caller, name, page, more),
      filesOf: (project) => this.life.filesOf(project),
    }
  }

  private get openHost(): OpenHost {
    return {
      deps: this.deps,
      kept: this.kept,
      aside: this.aside,
      asideHost: this.asideHost,
      pages: this.pages,
      patience: this.patience,
      untold: this.untold,
      restarting: () => this.restarting,
      installed: () => this.installed(),
      has: (caller, name) => this.has(caller, name),
      turn: (caller, name, work) => this.turn(caller, name, work),
      inTurn: (caller, name, work) => this.inTurn(caller, name, work),
      browserOf: (project) => this.life.browserOf(project),
      full: (project, owner, tabs) => this.full(project, owner, tabs),
      taken: (project, owner, tabs) => this.taken(project, owner, tabs),
      keep: (browser, caller, name, page, more) => this.keep(browser, caller, name, page, more),
      say: (caller, name, event) => this.say(caller, name, event),
      used: (tab, work) => this.used(tab, work),
      now: () => this.now(),
    }
  }

  private get pagesHost(): PagesHost {
    return {
      deps: this.deps,
      engine: this.engine,
      kept: this.kept,
      pages: this.pages,
      stopped: () => this.stopped,
      installed: () => this.installed(),
      known: (project) => this.life.known(project),
      browserOf: (project) => this.life.browserOf(project),
      inTurn: (caller, name, work) => this.inTurn(caller, name, work),
      full: (project, owner, tabs) => this.full(project, owner, tabs),
      taken: (project, owner, tabs) => this.taken(project, owner, tabs),
      openAt: (caller, name, addressFor, by) => openAt(this.openHost, caller, name, addressFor, by),
    }
  }

  /** Whether a restart or a crash closed the caller's tab of this name, and nobody has opened it again. */
  async lost(caller: Caller, name: string): Promise<boolean> {
    return this.kept.get(shutKey(caller.project, ownerOf(caller), name)) !== undefined && !(await this.has(caller, name))
  }

  /** The names stand in the desktop app now: nothing of them is to be opened again here. */
  forget(caller: Caller, names: readonly string[]): void {
    for (const name of names) this.kept.delete(shutKey(caller.project, ownerOf(caller), name))
  }

  /** The names no new tab takes: of the open ones, and of those that wait to be opened again. */
  private taken(project: string, owner: string, tabs: ReadonlyMap<string, Tab>): { has(name: string): boolean } {
    return { has: (name) => tabs.has(name) || this.kept.get(shutKey(project, owner, name)) !== undefined || this.aside.get(shutKey(project, owner, name)) !== undefined }
  }

  /** Gives a tab up to the desktop app (BTN-2365): it closes at once, and a call at work in it ends there. */
  async leave({ name, ...caller }: TabTarget): Promise<LeftTab> {
    const tabs = (await this.life.known(caller.project))?.tabs.get(ownerOf(caller))
    const tab = tabs?.get(name)
    if (tabs === undefined || tab === undefined || tab.closed) throw fail('browser.noTab', { name })
    const left = await leftOf(tab.page)
    tab.abandon()
    tabs.delete(name)
    this.forget(caller, [name])
    await tab.close()
    this.say(caller, name, 'closed here: moved to the desktop app')
    return left
  }

  /**
   * Opens a session's page file for the person (BTN-2211): in the tab that shows it already, or in a new one named by
   * the file; the tab's name. Throws a notice, and downloads no browser: the page has a way to show the file without one.
   */
  show(target: TabTarget, file: string): Promise<string> {
    return showFile(this.pagesHost, target, file)
  }

  /** The address of a page file of the session's folder for a tab of the person (BTN-2566); throws a notice. */
  personAddress(caller: Caller, file: string): Promise<string> {
    return personAddress(this.pagesHost, caller, file)
  }

  /**
   * Opens a tab for the person (BTN-2221): an address in the tab `name` or in a new one, an empty tab without it. Their own
   * address asks nobody. It does not wait for the page: whoever watches the tab sees how it goes. Throws a notice.
   * `left` — the tab stood on a session's machine, and its site has the sign-in from there. `lasts` — the tab is the
   * person's for as long as they want it: it is not closed for being idle, and one that is open already stays as it is.
   * `kept` — the tab is opened again after its browser was closed under it (BTN-2592); an open one stays too.
   */
  openFor(target: TabTarget, url: string | null, options: { left?: LeftTab; lasts?: boolean; kept?: KeptTab } = {}): Promise<string> {
    return openForPerson(this.openHost, target, url, options)
  }

  /** The service is stopping: the desktop app's own tabs are closed by its quit, which is no restart. */
  private get restarting(): boolean {
    return this.stopped && this.deps.context === undefined
  }

  private say(caller: Caller, name: string, event: string): void {
    ;(this.deps.tabLog ?? this.deps.log)(tabLine(caller, name, event))
  }

  private installed(): void {
    const cause = this.engine.problem()
    if (this.engine.installed() === undefined || cause !== undefined) throw fail('browser.noEngine', {}, cause === undefined ? {} : { cause })
  }

  /** The files the tabs of this computer have taken, as the page lists them. */
  downloads(): TabDownload[] {
    return this.records.list()
  }

  /** A file a tab of the chat took, still where it was saved, for the person. */
  download(project: string, chat: string, id: string): Promise<{ path: string; name: string }> {
    return savedDownload(this.records, project, chat, id)
  }

  /** The person stops a file on its way, or takes one that did not come again. */
  actDownload(project: string, chat: string, id: string, act: DownloadAct): Promise<void> {
    return actOnDownload(this.records, project, chat, id, act)
  }

  look(caller: Caller, name: string, what: Look): Promise<string> {
    return this.on(caller, name, ['look', what], (tab) => tab.look(what))
  }

  act(caller: Caller, name: string, steps: Step[]): Promise<{ text: string; failed: boolean }> {
    return this.on(caller, name, ['act', steps], async (tab) => tab.act(await withFiles(steps, this.deps.folder(caller))), ({ text }) => text)
  }

  shot(caller: Caller, name: string, options: { on?: string; full?: boolean }): Promise<Shot> {
    return this.on(caller, name, ['shot', options], (tab) => tab.shot(options))
  }

  motion(caller: Caller, name: string, ask: MotionAsk): Promise<Motion> {
    const real = async (): Promise<MotionAsk> => {
      const folder = this.deps.folder(caller)
      return { ...ask, start: ask.start && (await withFiles([ask.start], folder))[0], again: ask.again && (await withFiles(ask.again, folder)) }
    }
    return this.on(caller, name, ['motion', ask], async (tab) => tab.motion(await real()), ({ text }) => text)
  }

  /** One address in many cases, in contexts of their own beside the caller's tabs. */
  async grid(caller: Caller, ask: GridAsk): Promise<Grid> {
    const url = addressOf(ask.url)
    return this.inTurn(caller, GRID, async (owner) => {
      const steps = await withFiles(ask.steps, this.deps.folder(caller))
      const { context, hidden, gate } = await this.life.browserOf(caller.project)
      const whose = gateOwner(caller, owner, GRID)
      const why = await gate.unasked(url, whose)
      if (why !== undefined) throw new BrowserRefused(`${url} did not open: ${why}`)
      return gridOf(context, hidden, { ...ask, url, steps }, (page) => gate.addSilent(page, whose))
    })
  }

  /** The caller's tabs, one line each. */
  async list(caller: Caller): Promise<string[]> {
    const owner = ownerOf(caller)
    const browser = await this.life.known(caller.project)
    const tabs = browser?.tabs.get(owner)
    const lost = this.kept.of(caller.project, owner).filter(({ name }) => tabs?.has(name) !== true)
    const aside = this.aside.of(caller.project, owner).map((each) => asideLine(each, (url) => browser?.hidden.scrub(url) ?? url))
    return [...(await Promise.all([...(tabs?.values() ?? [])].map((tab) => tab.line()))), ...aside, ...lost.map(lostLine)]
  }

  async closeTab(caller: Caller, name: string, why = 'by the session'): Promise<void> {
    // A call of the tab may wait for a person, and this one for its turn after it.
    ;(await this.life.known(caller.project))?.tabs.get(ownerOf(caller))?.get(name)?.abandon()
    return this.turn(caller, name, async (owner) => {
      const tabs = (await this.life.known(caller.project))?.tabs.get(owner)
      const tab = tabs?.get(name)
      const key = shutKey(caller.project, owner, name)
      this.untold.delete(key)
      const lost = this.kept.delete(key) && tab === undefined
      // Closed as it stands: nothing of the debugger is needed for that.
      const aside = this.aside.delete(key)
      aside?.view.close()
      if (tab === undefined && !lost && aside === undefined) throw missing(name, tabs, this.shutByPerson.has(key))
      tabs?.delete(name)
      if (tab !== undefined) await this.signIns.probe(caller.project, tab.page)
      await tab?.close()
      this.say(caller, name, `closed ${why}`)
    })
  }

  /** Closes a tab for the person (BTN-2390); one that is gone already is no failure. */
  async closeFor({ name, ...caller }: TabTarget, why = 'by the person'): Promise<void> {
    const tabs = (await this.life.known(caller.project))?.tabs.get(ownerOf(caller))
    const key = shutKey(caller.project, ownerOf(caller), name)
    if (tabs?.has(name) !== true && this.kept.get(key) === undefined && this.aside.get(key) === undefined) return
    this.shutByPerson.add(key)
    await this.closeTab(caller, name, why).catch((error: unknown) => {
      if (tabs?.has(name) === true) throw error
    })
  }

  /**
   * The tab's picture and a person's input into it (BTN-2208), beside the agent's calls: a call may take half a minute.
   * A watched tab is not idle. Throws a notice for the person, not a word for the agent.
   */
  async watch(caller: Caller, name: string, sink: TabSink, cast?: Cast): Promise<TabChannel> {
    if (this.restarting) throw fail('browser.restarting', { name })
    // Watching takes the debugger: a tab the person only opened gets it now; one left to them stands in the app, and stays so.
    const key = shutKey(caller.project, ownerOf(caller), name)
    if (this.aside.get(key) !== undefined) {
      await this.inTurn(caller, name, (owner) => connectUntouched(this.asideHost, caller, owner, name))
      if (this.aside.get(key) !== undefined) throw fail('browser.inApp', { name })
    }
    await restoreTab(this.openHost, caller, name)
    const host: WatchHost = {
      deps: this.deps,
      known: (project) => this.life.known(project),
      now: () => this.now(),
      say: (whose, tab, event) => this.say(whose, tab, event),
      paint: (project, browser, tab, dark) => this.life.paint(project, browser, tab, dark),
    }
    let channel: TabChannel | undefined
    const cut = () => {
      this.cuts.delete(cut)
      channel?.close()
      sink.ended(notice('browser.restarting', { name }))
    }
    const ended = (why: Notice) => {
      this.cuts.delete(cut)
      sink.ended(why)
    }
    const open = (channel = await watchTabOf(host, caller, name, { ...sink, ended }, cast))
    this.cuts.add(cut)
    return {
      ...open,
      close: () => {
        this.cuts.delete(cut)
        open.close()
      },
    }
  }

  /** `SiteSignIns.sites`. */
  sites(project: string): Promise<SiteRow[]> {
    return this.signIns.sites(project)
  }

  /** `SiteSignIns.signOut`. */
  signOut(project: string, what: SignOut): Promise<void> {
    return this.signIns.signOut(project, what)
  }

  /** `IdleSweep.run`. */
  sweep(): Promise<void> {
    return this.idle.run()
  }

  /** Every browser is closed, and none starts again. */
  async close(): Promise<void> {
    this.stopped = true
    if (this.restarting) for (const cut of [...this.cuts]) cut()
    this.unheard()
    this.records.flush()
    clearInterval(this.timer)
    this.timer = undefined
    await Promise.all([this.life.cleaned, this.engine.close(), this.pages.close(), ...this.life.endAll()])
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  private async used<T>(tab: Tab, work: () => Promise<T>): Promise<T> {
    try {
      return await work()
    } finally {
      tab.usedAt = this.now()
    }
  }

  /** `told` — the answer in words of a call that does something. */
  private on<T>(caller: Caller, name: string, what: unknown, work: (tab: Tab) => Promise<T>, told?: (value: T) => string): Promise<T> {
    const since = Date.now()
    return this.turn(caller, name, async (owner) => {
      await takeBack(this.asideHost, caller, owner, name)
      const tabs = (await this.life.known(caller.project))?.tabs.get(owner)
      const tab = tabs?.get(name)
      const key = shutKey(caller.project, owner, name)
      if (tab === undefined) {
        const lost = this.kept.get(key)
        if (lost !== undefined) throw new BrowserRefused(closedUnder(name, lost.url))
        throw missing(name, tabs, this.shutByPerson.has(key))
      }
      if (tab.closed) {
        tabs!.delete(name)
        this.kept.delete(key)
        throw new BrowserRefused(`tab ${name} closed or crashed: open the address again`)
      }
      if (this.untold.delete(key)) throw new BrowserRefused(reopened(name))
      return this.patience.run(tab, { what: JSON.stringify(what), since, ...(told !== undefined && { told }) }, () => this.used(tab, () => work(tab)))
    })
  }

  private async turn<T>(caller: Caller, name: string, work: (owner: string) => Promise<T>): Promise<T> {
    if (!TAB_NAME.test(name)) throw new BrowserRefused('a tab name is up to 40 letters, digits, dots, dashes and underscores')
    const begun = !this.restarting
    try {
      return await this.inTurn(caller, name, work)
    } catch (error) {
      if (begun && this.restarting && !(error instanceof NoticeError)) throw new BrowserRefused(CUT_SHORT)
      throw error
    }
  }

  private async inTurn<T>(caller: Caller, name: string, work: (owner: string) => Promise<T>): Promise<T> {
    const owner = ownerOf(caller)
    const whose = `${caller.project}/${owner}`
    const key = `${whose}/${name}`
    this.calls.set(whose, (this.calls.get(whose) ?? 0) + 1)
    const before = this.turns.get(key) ?? Promise.resolve()
    const mine = before.catch(() => {}).then(() => work(owner))
    this.turns.set(key, mine)
    try {
      return await mine
    } finally {
      if (this.turns.get(key) === mine) this.turns.delete(key)
      this.life.used(caller.project)
      const left = this.calls.get(whose)! - 1
      if (left === 0) this.calls.delete(whose)
      else this.calls.set(whose, left)
    }
  }

  private keep(browser: Running, caller: Caller, name: string, page: Page, more?: TabMade): Tab {
    return keepTab(this.tabHost, browser, caller, name, page, more)
  }

  /** Whether the owner has all the tabs they may have, those left to the person counted. */
  private full(project: string, owner: string, tabs: ReadonlyMap<string, Tab>): boolean {
    return tabs.size + this.aside.of(project, owner).length >= TABS_EACH
  }

  private get tabHost(): TabHost {
    return {
      deps: this.deps,
      records: this.records,
      kept: this.kept,
      shutByPerson: this.shutByPerson,
      dark: this.life.dark,
      filesOf: (project) => this.life.filesOf(project),
      now: () => this.now(),
      say: (caller, name, event) => this.say(caller, name, event),
      taken: (project, owner, tabs) => this.taken(project, owner, tabs),
      known: (project) => this.life.known(project),
      beside: (project, owner) => this.aside.of(project, owner).length,
      watch: (project, page) => this.signIns.watch(project, page),
    }
  }
}
