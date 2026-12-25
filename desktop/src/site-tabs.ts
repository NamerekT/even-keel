import { randomUUID } from 'node:crypto'
import type { Duplex } from 'node:stream'
import { dialog, shell, type ContextMenuParams, type DownloadItem, type HandlerDetails, type WebContents, type WebContentsViewConstructorOptions, type WindowOpenHandlerResponse } from 'electron'
import { readAddress } from '../../src/browser/address.js'
import type { Box } from '../../src/browser/place.js'
import type { Tab } from '../../src/browser/tab.js'
import { inputsOf } from '../../src/browser/tab-input.js'
import type { AppTab, AppTabNews } from '../../web/src/desktop/bridge.js'
import { addTab, agentContext, begin, carryDownload, targetOf, type AgentBrowser } from './agent-pages.js'
import type { AgentPlace, AgentTab } from './agent-tabs.js'
import type { TabsAsk } from './channels.js'
import { showSiteMenu } from './context-menu.js'
import { siteOf } from './rules.js'
import { SiteSessions, type SitePlace } from './site-sessions.js'
import { SiteTab } from './site-tab.js'
import type { Stage } from './stage.js'
import { boxOf, coverOf, isAgentTabId, isTabId, marksOf, newestUrl, siteAgent, siteMayUse, toForget } from './tab-rules.js'
import type { Texts } from './texts.js'

/** Live tabs of the person at once; past it the longest hidden one is closed and opens again by its address. */
const MAX_TABS = 20
/** Live tabs one site opened. */
const MAX_OPENED = 8
const PROJECT = /^[\w-]{1,64}$/

export interface SiteTabsDeps {
  hub(): string | null
  texts(): Texts
  /** The app's own name of itself to the sites, before `siteAgent`. */
  agent(): string
  /** The stage of the window this hub's page is in. */
  stageOf(contents: WebContents): Stage | null
  /** The file of what the person let the sites use. */
  permissions: string
  /** A way to the `localhost` of a session's machine. */
  tunnel(place: AgentPlace): Promise<Duplex>
  /** The tabs of the sessions here are others now. */
  listed(ids: string[]): void
}

interface Live {
  tab: SiteTab
  place: SitePlace
  /** The hub's pages that asked for it. */
  viewers: Set<WebContents>
  /** Where it is on view. */
  stage: Stage | null
  /** A session's tab: the browser of its code. */
  browser: AgentBrowser | null
  named: AgentTab | null
}

/** The app's own tabs: they belong to the app, and a page of the hub finds them by their ids however many times it is loaded. */
export class SiteTabs {
  private readonly live = new Set<Live>()
  /** The last address of the tabs closed for room. */
  private readonly left = new Map<string, string>()
  private readonly sessions: SiteSessions

  constructor(private readonly deps: SiteTabsDeps) {
    this.sessions = new SiteSessions({ ...deps, tabOf: (contents) => this.liveOf(contents)?.tab, download: (item, contents) => this.download(item, contents) })
  }

  /** What a page of the hub asks; the page is new to an older app, so each thing is looked at. */
  handle(from: WebContents, ask: TabsAsk): void {
    if (ask.do === 'open') return this.open(from, ask.tab)
    if (ask.do === 'cover') {
      const cover = coverOf(ask.cover)
      if (cover !== undefined) this.deps.stageOf(from)?.cover(cover)
      return
    }
    const live = this.byId(ask.id)
    if (live === undefined) return
    if (ask.do === 'place') this.place(from, live, ask.box === null ? null : boxOf(ask.box))
    if (ask.do === 'input') for (const input of inputsOf([ask.input]) ?? []) live.tab.input(input)
    if (ask.do === 'draw') live.tab.draw(marksOf(ask.marks), ask.under === null ? null : boxOf(ask.under))
    if (ask.do === 'save' && typeof ask.file === 'string') void live.tab.agent?.save(ask.file)
    if (ask.do === 'close') {
      if (live.named === null) this.close(live)
      else live.named.close()
    }
  }

  async signOut(project: unknown): Promise<boolean> {
    if (typeof project !== 'string' || !PROJECT.test(project)) return false
    const texts = this.deps.texts()
    const { response } = await dialog.showMessageBox({ type: 'question', title: 'Even Keel', message: texts.signOut, detail: texts.signOutHint, buttons: [texts.signOutYes, texts.cancel], defaultId: 0, cancelId: 1, noLink: true })
    if (response !== 0) return false
    const tabs = [...this.live].filter(({ place }) => place.project === project).map(({ tab }) => tab)
    const back = await Promise.all(tabs.map((tab) => tab.empty()))
    await this.sessions.forget(project)
    for (const each of back) each()
    return true
  }

  /** Another hub has other projects. */
  closeAll(): void {
    for (const each of [...this.live]) this.close(each)
    this.left.clear()
    this.sessions.anew()
  }

  /** The pages of a project on a machine as a browser for its sessions. */
  context(place: AgentPlace, downloads: string) {
    return agentContext(
      {
        agent: () => siteAgent(this.deps.agent()),
        ready: (each) => this.sessions.ready(each),
        make: (browser) => this.make(`page:${randomUUID()}`, place, { webPreferences: this.preferences(place, true) }, browser).tab,
      },
      place,
      downloads,
    )
  }

  /** A session's tab has its name: the pages of the hub can show it. */
  async came(named: AgentTab): Promise<void> {
    const target = await targetOf(named.tab.page)
    const live = [...this.live].find(({ tab }) => tab.agent?.target === target)
    if (live === undefined) return
    live.named = named
    await live.tab.named(named)
    this.tellList()
  }

  /** `BrowsersDeps.sizeOf` of the sessions' tabs. */
  sizeOf(asked: Tab): { width: number; height: number } | undefined {
    return [...this.live].find(({ named }) => named?.tab === asked)?.tab.size
  }

  /** `BrowsersDeps.resize` of the sessions' tabs. */
  resize(asked: Tab, size: { width: number; height: number }): boolean {
    return [...this.live].find(({ named }) => named?.tab === asked)?.tab.resized(size) ?? false
  }

  /** `BrowsersDeps.paints`: one on view here follows the app's theme. */
  paints(asked: Tab): boolean {
    return [...this.live].find(({ named }) => named?.tab === asked)?.tab.rests ?? false
  }

  /** The tabs of the sessions, by `agentTabId`. */
  agents(): string[] {
    return [...new Set([...this.live].filter(({ named }) => named !== null).map(({ tab }) => tab.id))]
  }

  /** The newest: a task's session may have gone on to another machine, and its tab of the same name is there still. */
  private byId(id: string): Live | undefined {
    return [...this.live].findLast(({ tab }) => tab.id === id)
  }

  private liveOf(contents: WebContents | undefined): Live | undefined {
    return contents === undefined ? undefined : [...this.live].find(({ tab }) => tab.contents === contents)
  }

  private open(from: WebContents, asked: AppTab): void {
    const { id } = asked ?? {}
    if (isAgentTabId(id)) {
      const live = this.byId(id)
      // A session's tab is opened by its session alone.
      return live === undefined ? this.tellTo(from, id, { kind: 'gone', why: 'closed' }) : this.view(from, live)
    }
    if (!isTabId(id) || typeof asked.project !== 'string' || !PROJECT.test(asked.project)) return
    let live = this.byId(id)
    if (live === undefined) {
      const read = readAddress(newestUrl(String(asked.url ?? ''), this.left.get(id)))
      this.left.delete(id)
      const place = { project: asked.project, machine: null }
      live = this.make(id, place, { webPreferences: this.preferences(place, false) }, null)
      if ('url' in read) live.tab.load(read.url)
    }
    this.view(from, live)
  }

  private view(from: WebContents, { tab, viewers }: Live): void {
    if (!viewers.has(from)) {
      viewers.add(from)
      from.once('destroyed', () => viewers.delete(from))
    }
    tab.tellAll((news) => this.tellTo(from, tab.id, news))
  }

  private make(id: string, place: SitePlace, options: WebContentsViewConstructorOptions, browser: AgentBrowser | null): Live {
    const live: Live = {
      place,
      viewers: new Set(),
      stage: null,
      browser,
      named: null,
      tab: new SiteTab(
        {
          id,
          agent: browser !== null,
          texts: this.deps.texts,
          tell: (news) => this.tell(live, news),
          opens: (details) => this.opens(live, details),
          leave: () => {
            live.stage?.leave(live.tab)
            this.tell(live, { kind: 'leave' })
          },
          focused: (on) => live.stage?.keys(live.tab, on),
          fullScreen: (on) => live.stage?.tabFullScreen(live.tab, on),
          menu: (params) => this.menu(live, params),
          close: () => this.close(live),
          gone: (why) => {
            this.tell(live, { kind: 'gone', why })
            this.close(live)
          },
        },
        options,
      ),
    }
    this.live.add(live)
    if (browser !== null) return live
    const own = [...this.live].filter((each) => each.browser === null)
    for (const old of toForget(own.map(({ tab }) => ({ id: tab.id, hidden: tab.hiddenSince })), MAX_TABS)) {
      const forgotten = this.byId(old)!
      if (forgotten === live) continue
      this.left.set(old, forgotten.tab.url)
      this.close(forgotten)
    }
    return live
  }

  private place(from: WebContents, live: Live, box: Box | null): void {
    const stage = this.deps.stageOf(from)
    if (box === null) {
      // Another window may have it by now.
      if (stage === null || live.stage !== stage) return
      stage.take(live.tab)
      live.stage = null
      return
    }
    if (stage === null) return
    if (live.stage !== stage) live.stage?.take(live.tab)
    live.stage = stage
    stage.put(live.tab, box)
  }

  private close(live: Live): void {
    if (!this.live.delete(live)) return
    // Its page is told by the site's own end of it (`gone`), or closes it itself; the agent's is told here.
    if (live.browser !== null && !live.tab.isClosed) this.tell(live, { kind: 'gone', why: 'closed' })
    live.tab.close()
    live.stage?.take(live.tab)
    live.stage = null
    live.browser?.bridge.gone(live.tab.agent!.target)
    if (live.named !== null) this.tellList()
    for (const each of this.live) {
      const opened = each.tab.opened.filter(({ tab }) => tab !== live.tab)
      if (opened.length === each.tab.opened.length) continue
      each.tab.opened = opened
      each.tab.changed()
    }
  }

  /** A new window of the site is a tab beside it; the site keeps its `window.opener`, which a sign-in in a window needs. */
  private opens(by: Live, { url, disposition }: HandlerDetails): WindowOpenHandlerResponse {
    if (siteOf(url) === null && url !== '' && url !== 'about:blank' && !url.startsWith('blob:')) {
      if (by.tab.byPerson && siteMayUse('openExternal', url)) void shell.openExternal(url)
      return { action: 'deny' }
    }
    // The session's code has a limit of its own.
    if (by.browser === null && by.tab.opened.length >= MAX_OPENED) {
      by.tab.fail({ code: 'browser.popupFull', params: { limit: MAX_OPENED } })
      return { action: 'deny' }
    }
    return {
      action: 'allow',
      outlivesOpener: true,
      // Its page is made before `openBy`, whose preferences come too late for this one.
      overrideBrowserWindowOptions: { webPreferences: { nodeIntegrationInSubFrames: true } },
      createWindow: (options) => {
        const { webContents } = options as { webContents?: WebContents }
        return this.openBy(by, disposition === 'background-tab', webContents === undefined ? url : null, webContents).contents
      },
    }
  }

  private openBy(by: Live, behind: boolean, url: string | null, webContents?: WebContents): SiteTab {
    const { browser, place } = by
    const webPreferences = this.preferences(place, browser !== null)
    const { tab } = this.make(browser === null ? `app:${randomUUID()}` : `page:${randomUUID()}`, place, webContents === undefined ? { webPreferences } : { webPreferences, webContents }, browser)
    // Before its first request: the gate of the session's code holds it from there.
    if (browser !== null) {
      const begun = url === null ? Promise.resolve() : begin(tab.contents)
      void begun
        .then(() => addTab(browser.bridge, tab, by.tab))
        .catch(() => {})
        .then(() => url !== null && !tab.isClosed && tab.load(url))
      return tab
    }
    if (url !== null) tab.load(url)
    by.tab.opened = [...by.tab.opened, { tab, behind }]
    by.tab.changed()
    return tab
  }

  private menu(live: Live, params: ContextMenuParams): void {
    const openTab = (url: string) => {
      if (live.browser === null && live.tab.opened.length >= MAX_OPENED) return live.tab.fail({ code: 'browser.popupFull', params: { limit: MAX_OPENED } })
      live.tab.agent?.took()
      this.openBy(live, false, url)
    }
    const { project } = live.place
    const { permissions } = this.sessions
    const answers = permissions.answered(project, live.tab.contents.getURL())
    showSiteMenu(live.tab, params, this.deps.texts(), openTab, answers, (site, thing, allowed) => permissions.change(project, site, thing, allowed))
  }

  private preferences(place: SitePlace, agent: boolean): Electron.WebPreferences {
    return {
      session: this.sessions.of(place),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      // Only the preload of `SiteSessions` in every frame, not Node: the pages are sandboxed.
      nodeIntegrationInSubFrames: true,
      focusOnNavigation: false,
      // The session's code answers a dialog of the site, as on its machine; a native one would wait for the person.
      ...(agent && { disableDialogs: true, backgroundThrottling: false }),
    }
  }

  private download(item: DownloadItem, contents: WebContents | undefined): void {
    const live = this.liveOf(contents)
    if (live?.browser == null) return item.cancel()
    // The person asked for it by the menu: the system asks them where to.
    if (!live.tab.isSaved(item.getURL())) carryDownload(live.browser, live.tab.agent!.target, item)
  }

  private tell(live: Live, news: AppTabNews): void {
    for (const each of live.viewers) this.tellTo(each, live.tab.id, news)
  }

  private tellList(): void {
    this.deps.listed(this.agents())
  }

  private tellTo(viewer: WebContents, id: string, news: AppTabNews): void {
    // Its page may be another site by now: a sign-in in front of the hub.
    if (!viewer.isDestroyed() && siteOf(viewer.getURL()) === this.deps.hub()) viewer.send('page:tabs-news', id, news)
  }
}
