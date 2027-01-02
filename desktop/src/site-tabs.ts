import { randomUUID } from 'node:crypto'
import type { Duplex } from 'node:stream'
import { shell, type ContextMenuParams, type DownloadItem, type HandlerDetails, type WebContents, type WebContentsViewConstructorOptions, type WindowOpenHandlerResponse } from 'electron'
import type { BrowserContext, Page } from 'playwright-core'
import { BrowserRefused } from '../../src/browser/engine.js'
import type { AsideDownload, AsideHooks, AsideView } from '../../src/browser/host-types.js'
import type { Box } from '../../src/browser/place.js'
import { pickSites, siteName, type SiteRow } from '../../src/browser/site-book.js'
import type { Tab } from '../../src/browser/tab.js'
import { inputsOf } from '../../src/browser/tab-input.js'
import type { AppTab, AppTabNews } from '../../web/src/desktop/bridge.js'
import { addTab, agentContext, begin, carryDownload, targetOf, type AgentBrowser } from './agent-pages.js'
import type { AgentPlace, AgentTab } from './agent-tabs.js'
import { appCaptureRoom } from './capture-room.js'
import type { TabsAsk } from './channels.js'
import { showSiteMenu } from './context-menu.js'
import { siteOf } from './rules.js'
import { SiteSessions } from './site-sessions.js'
import { SiteTab } from './site-tab.js'
import type { Stage } from './stage.js'
import { boxOf, coverOf, isAgentTabId, marksOf, pickKeysOf, signOutOf, siteMayUse, toForget } from './tab-rules.js'
import type { Texts } from './texts.js'

/** Live tabs the person opened, of all the chats; past it the longest hidden one is closed, and the page opens it again by its address. */
const MAX_TABS = 20
const PROJECT = /^[\w-]{1,64}$/

export interface SiteTabsDeps {
  hub(): string | null
  texts(): Texts
  /** The app's own name of itself to the sites (`appAgent`). */
  agent(): string
  /** The stage of the window this hub's page is in. */
  stageOf(contents: WebContents): Stage | null
  /** The file of what the person let the sites use. */
  permissions: string
  /** The setting: the window of a passkey a site opens by itself is held back. */
  holdPasskeys(): boolean
  /** A way to the `localhost` of a session's machine. */
  tunnel(place: AgentPlace): Promise<Duplex>
  /** The tabs of the sessions here are others now. */
  listed(ids: string[]): void
}

interface Live {
  tab: SiteTab
  place: AgentPlace
  /** The hub's pages that asked for it. */
  viewers: Set<WebContents>
  /** Where it is on view. */
  stage: Stage | null
  /** The browser of the session's code. */
  browser: AgentBrowser
  named: AgentTab | null
  aside: Aside | null
}

/** A tab that stands with the person with no debugger: left to them or opened by them, or a window its page has opened since. */
interface Aside {
  hooks: AsideHooks
  closed(byPerson?: boolean): void
  /** Of a window: its `OpenTab.id` and name, and the tab whose page opened it. */
  window?: { id: string; name: string; from: Live }
}

/** A page is taken back within this, or a dialog of it stands before the person. */
const BACK_MS = 10_000

/** A file the person takes in a left view, as the browser code keeps it. */
function personsFile(item: DownloadItem, tab: SiteTab): AsideDownload {
  const url = item.getURL()
  return {
    url,
    name: item.getFilename(),
    save: (path) => item.setSavePath(path),
    cancel: () => item.cancel(),
    again: () => tab.contents.downloadURL(url),
    onProgress: (listener) =>
      void item.on('updated', (_event, state) => {
        // Nobody is there to resume it.
        if (state === 'interrupted') return item.cancel()
        listener(item.getReceivedBytes(), item.getTotalBytes())
      }),
    onDone: (listener) => void item.once('done', (_event, state) => listener(state === 'completed')),
  }
}

/** The app's own tabs: they belong to the app, and a page of the hub finds them by their ids however many times it is loaded. */
export class SiteTabs {
  private readonly live = new Set<Live>()
  private readonly sessions: SiteSessions
  /** What each browser of the sessions' code makes its pages of, for a tab that is no page of it yet. */
  private readonly made = new WeakMap<BrowserContext, AgentBrowser>()

  constructor(private readonly deps: SiteTabsDeps) {
    const atContents = (id: number | undefined) => (id === undefined ? undefined : [...this.live].find(({ tab }) => tab.contents.id === id))
    this.sessions = new SiteSessions({
      ...deps,
      tabOf: (contents) => this.liveOf(contents)?.tab,
      machineOf: (id) => atContents(id)?.place.machine,
      barred: async (id, url) => (await atContents(id)?.aside?.hooks.barred(url)) ?? false,
      download: (item, contents) => this.download(item, contents),
    })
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
    if (ask.do === 'keys') live.tab.keys(pickKeysOf(ask.keys))
    if (ask.do === 'close') {
      if (live.named === null) this.close(live, true)
      else live.named.close()
    }
  }

  /** The sites the project's tabs here keep something of. */
  async sites(project: unknown): Promise<SiteRow[]> {
    if (typeof project !== 'string' || !PROJECT.test(project)) return []
    return this.sessions.sites(project, this.tabsOf(project).map((tab) => tab.contents))
  }

  /** The page has asked the person already. The tabs of the sites load again once they are forgotten. */
  async signOutSites(project: unknown, asked: unknown): Promise<void> {
    const what = signOutOf(asked)
    if (typeof project !== 'string' || !PROJECT.test(project) || what === undefined) return
    const wanted = pickSites(what)
    const tabs = this.tabsOf(project).filter((tab) => {
      const origin = siteOf(tab.url)
      return origin !== null && wanted(siteName(new URL(origin).hostname))
    })
    const back = await Promise.all(tabs.map((tab) => tab.empty()))
    try {
      await this.sessions.signOut(project, what)
    } finally {
      for (const each of back) each()
    }
  }

  private tabsOf(project: string): SiteTab[] {
    return [...this.live].filter(({ place, tab }) => place.project === project && !tab.isClosed).map(({ tab }) => tab)
  }

  /** The setting `holdPasskeys` has changed. */
  passkeys(): void {
    this.sessions.passkeys()
  }

  /** Another hub has other projects. */
  closeAll(): void {
    for (const each of [...this.live]) this.close(each)
    this.sessions.anew()
  }

  /** The pages of a project on a machine as a browser for its sessions. */
  async context(place: AgentPlace, downloads: string): Promise<BrowserContext> {
    const { context, pages } = await agentContext(
      {
        agent: () => this.deps.agent(),
        ready: (project) => this.sessions.ready(project),
        make: (browser) => this.make({ webPreferences: this.preferences(place.project) }, browser).tab,
      },
      place,
      downloads,
    )
    this.made.set(context, pages)
    return context
  }

  /** `BrowsersDeps.bare`: a tab the person opens is a page of Electron's own until its session calls it (BTN-2862). */
  async bare(context: BrowserContext, { id, url }: { id: string; url: string | null }, hooks: AsideHooks): Promise<AsideView> {
    const browser = this.made.get(context)
    if (browser === undefined) throw new Error('the app has no such browser')
    const live = this.make({ webPreferences: this.preferences(browser.place.project) }, browser, true)
    const view = this.viewAside(live, hooks)
    live.tab.id = id
    await begin(live.tab.contents)
    // Not waited for: whoever looks at the tab sees how it goes, and why it did not open.
    if (url !== null) live.tab.input({ kind: 'url', url })
    this.tellList()
    this.forget(live)
    return view
  }

  /** The page that captures the sessions' tabs for those who watch them elsewhere. */
  captures() {
    return appCaptureRoom(async (page, by) => {
      const target = await targetOf(page)
      const live = [...this.live].find(({ tab }) => tab.agent.target === target)
      if (live === undefined) throw new Error('the tab to capture is gone')
      const { contents, agent } = live.tab
      // What we draw in the site would be in the video.
      const done = agent.captured()
      return { stream: () => contents.getMediaSourceId(by), done }
    })
  }

  /** A session's tab has its name: the pages of the hub can show it. */
  async came(named: AgentTab): Promise<void> {
    const target = await targetOf(named.tab.page)
    const live = [...this.live].find(({ tab }) => tab.agent.target === target)
    if (live === undefined) return
    live.named = named
    live.aside = null
    await live.tab.named(named)
    this.tellList()
    if (named.tab.lasts) this.forget(live)
  }

  /** `BrowsersDeps.leaves` of the sessions' tabs. */
  leave(asked: Tab, hooks: AsideHooks): AsideView {
    const live = [...this.live].find(({ named }) => named?.tab === asked)
    if (live === undefined) throw new BrowserRefused('the app is still taking this tab in: call again')
    live.named = null
    live.browser.bridge.gone(live.tab.agent.target)
    const view = this.viewAside(live, hooks)
    live.tab.release()
    return view
  }

  private viewAside(live: Live, hooks: AsideHooks): AsideView {
    const aside: Aside = { hooks, closed: () => {} }
    live.aside = aside
    return {
      url: () => live.tab.url,
      title: () => live.tab.title,
      label: () => live.tab.ownLabel,
      back: (context) => this.back(live, context),
      close: () => this.close(live),
      onClosed: (listener) => (aside.closed = listener),
    }
  }

  /** Puts the debugger back on a left page as it stands: the library sees a new page, which is no window of any. */
  private async back({ tab, browser }: Live, context: BrowserContext): Promise<Page> {
    tab.agent.attach()
    const added = addTab(browser.bridge, tab, undefined, true)
    const page = context.waitForEvent('page', { predicate: async (each) => (await targetOf(each)) === (await added), timeout: BACK_MS })
    try {
      await added
      return await page
    } catch (error) {
      page.catch(() => {})
      browser.bridge.gone(tab.agent.target)
      tab.agent.release()
      throw error
    }
  }

  /** Makes room among the tabs the person opened. */
  private forget(newest: Live): void {
    const lasting = [...this.live].filter(({ named, aside }) => named?.tab.lasts === true || aside?.hooks.lasts === true)
    for (const old of toForget(lasting.map(({ tab }) => ({ id: tab.id, hidden: tab.hiddenSince })), MAX_TABS)) {
      const live = this.byId(old)
      if (live === undefined || live === newest) continue
      live.named?.told(`the app closes it: more than ${MAX_TABS} tabs of the person are kept`)
      this.close(live)
    }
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

  /** The tabs of the sessions, by `agentTabId`, those left to the person too. */
  agents(): string[] {
    return [...new Set([...this.live].filter(({ named, aside }) => named !== null || aside !== null).map(({ tab }) => tab.id))]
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
    if (typeof id !== 'string') return
    // Its session opens it, or the person through the hub: a page alone never does.
    const live = isAgentTabId(id) ? this.byId(id) : undefined
    if (live === undefined) this.tellTo(from, id, { kind: 'gone', why: 'closed' })
    else this.view(from, live)
  }

  private view(from: WebContents, { tab, viewers }: Live): void {
    if (!viewers.has(from)) {
      viewers.add(from)
      from.once('destroyed', () => viewers.delete(from))
    }
    tab.tellAll((news) => this.tellTo(from, tab.id, news))
  }

  private make(options: WebContentsViewConstructorOptions, browser: AgentBrowser, bare = false): Live {
    const live: Live = {
      place: browser.place,
      viewers: new Set(),
      stage: null,
      browser,
      named: null,
      aside: null,
      tab: new SiteTab(
        {
          id: `page:${randomUUID()}`,
          texts: this.deps.texts,
          tell: (news) => this.tell(live, news),
          opens: (details) => this.opens(live, details),
          leave: () => {
            live.stage?.leave(live.tab)
            this.tell(live, { kind: 'leave' })
          },
          pick: (mode) => {
            // The keyboard with the page: its Escape gives the mode up.
            live.stage?.leave(live.tab)
            this.tell(live, { kind: 'pick', mode })
          },
          focused: (on) => live.stage?.keys(live.tab, on),
          fullScreen: (on) => live.stage?.tabFullScreen(live.tab, on),
          menu: (params) => this.menu(live, params),
          hold: async () => (await live.stage?.hold(live.tab)) ?? (() => {}),
          close: () => this.close(live),
          seen: (on) => live.named?.told(on ? 'shown in the app window itself' : 'no longer on view in the app window'),
          log: (event) => (live.named === null ? console.log(event) : live.named.told(event)),
          gone: (why) => {
            this.tell(live, { kind: 'gone', why })
            this.close(live)
          },
          windows: () => [...this.live].flatMap(({ aside, tab }) => (aside?.window?.from === live ? [{ id: aside.window.id, name: aside.window.name, opener: 'person' as const, label: tab.ownLabel, url: tab.url }] : [])),
          barred: async (url) => (await live.aside?.hooks.barred(url)) ?? false,
        },
        options,
        bare,
      ),
    }
    this.live.add(live)
    this.sessions.books.watch(browser.place.project, live.tab.contents)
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

  private close(live: Live, byPerson = false): void {
    if (!this.live.delete(live)) return
    // Its page is told by the site's own end of it (`gone`), or here.
    if (!live.tab.isClosed) this.tell(live, { kind: 'gone', why: 'closed' })
    live.tab.close()
    live.stage?.take(live.tab)
    live.stage = null
    live.browser.bridge.gone(live.tab.agent.target)
    if (live.named !== null || live.aside !== null) this.tellList()
    live.aside?.closed(byPerson)
    live.aside?.window?.from.tab.changed()
  }

  /** A new window of the site is a tab beside it; the site keeps its `window.opener`, which a sign-in in a window needs. */
  private opens(by: Live, { url }: HandlerDetails): WindowOpenHandlerResponse {
    if (siteOf(url) === null && url !== '' && url !== 'about:blank' && !url.startsWith('blob:')) {
      if (by.tab.byPerson && siteMayUse('openExternal', url)) void shell.openExternal(url)
      return { action: 'deny' }
    }
    if (by.aside !== null && !by.aside.hooks.room()) return { action: 'deny' }
    return {
      action: 'allow',
      outlivesOpener: true,
      // Its page is made before `openBy`, whose preferences come too late for this one.
      overrideBrowserWindowOptions: { webPreferences: { nodeIntegrationInSubFrames: true } },
      createWindow: (options) => {
        const { webContents } = options as { webContents?: WebContents }
        return this.openBy(by, webContents === undefined ? url : null, webContents).contents
      },
    }
  }

  private openBy(opener: Live, url: string | null, webContents?: WebContents): SiteTab {
    const { tab: by, browser, aside } = opener
    const webPreferences = this.preferences(browser.place.project)
    const options = webContents === undefined ? { webPreferences } : { webPreferences, webContents }
    if (aside !== null) return this.openAside(opener, aside.hooks, options, url)
    const { tab } = this.make(options, browser)
    // Before its first request: the gate of the session's code holds it from there.
    const begun = url === null ? Promise.resolve() : begin(tab.contents)
    void begun
      .then(() => addTab(browser.bridge, tab, by))
      .catch(() => {})
      .then(() => url !== null && !tab.isClosed && tab.load(url))
    return tab
  }

  /** A window of a page left to the person: born with no debugger, as its opener stands, and no page of the library's. */
  private openAside(by: Live, hooks: AsideHooks, options: WebContentsViewConstructorOptions, url: string | null): SiteTab {
    const live = this.make(options, by.browser, true)
    const view = this.viewAside(live, hooks)
    const { id, name, tabId } = hooks.window(view)
    live.tab.id = tabId
    live.aside!.window = { id, name, from: by }
    if (url !== null) live.tab.load(url)
    this.tellList()
    by.tab.changed()
    return live.tab
  }

  private menu(live: Live, params: ContextMenuParams): void {
    const openTab = (url: string) => {
      if (live.aside !== null && !live.aside.hooks.room()) return
      live.tab.agent.took()
      this.openBy(live, url)
    }
    const { project } = live.place
    const { permissions } = this.sessions
    const answers = permissions.answered(project, live.tab.contents.getURL())
    showSiteMenu(live.tab, params, this.deps.texts(), openTab, answers, (site, thing, allowed) => permissions.change(project, site, thing, allowed))
  }

  private preferences(project: string): Electron.WebPreferences {
    return {
      session: this.sessions.of(project),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      // Only the preload of `SiteSessions` in every frame, not Node: the pages are sandboxed.
      nodeIntegrationInSubFrames: true,
      focusOnNavigation: false,
      // The session's code answers a dialog of the site, or asks the person at it (`AgentSide`).
      disableDialogs: true,
      backgroundThrottling: false,
    }
  }

  private download(item: DownloadItem, contents: WebContents | undefined): void {
    const live = this.liveOf(contents)
    if (live === undefined) return item.cancel()
    const { tab, browser } = live
    // The system asks the person where to: they asked for it by the menu.
    if (tab.isSaved(item.getURL())) return
    if (live.aside !== null) return live.aside.hooks.download(personsFile(item, tab))
    carryDownload(browser, tab.agent.target, item)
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
