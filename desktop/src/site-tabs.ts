import { randomUUID } from 'node:crypto'
import { dialog, session, shell, type ContextMenuParams, type HandlerDetails, type Session, type WebContents, type WebContentsViewConstructorOptions, type WindowOpenHandlerResponse } from 'electron'
import { readAddress } from '../../src/browser/address.js'
import { Addresses } from '../../src/browser/addresses.js'
import type { Box } from '../../src/browser/place.js'
import { inputsOf } from '../../src/browser/tab-input.js'
import type { AppTab, AppTabNews } from '../../web/src/desktop/bridge.js'
import type { TabsAsk } from './channels.js'
import { showSiteMenu } from './context-menu.js'
import { siteOf } from './rules.js'
import { siteKey, SitePermissions, thingsAsked, type SiteQuestion } from './site-permissions.js'
import { SiteTab } from './site-tab.js'
import type { Stage } from './stage.js'
import { boxOf, coverOf, hubClosed, isTabId, marksOf, newestUrl, siteAgent, siteMayUse, toForget } from './tab-rules.js'
import type { Texts } from './texts.js'

/** Live tabs at once; past it the longest hidden one is closed and opens again by its address. */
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
}

interface Live {
  tab: SiteTab
  project: string
  /** The hub's pages that asked for it. */
  viewers: Set<WebContents>
  /** Where it is on view. */
  stage: Stage | null
}

/** The app's own tabs: they belong to the app, and a page of the hub finds them by their ids however many times it is loaded. */
export class SiteTabs {
  private readonly live = new Map<string, Live>()
  /** The last address of the tabs closed for room. */
  private readonly left = new Map<string, string>()
  private readonly sessions = new Map<string, Session>()
  private readonly addresses: Addresses
  private readonly permissions: SitePermissions

  constructor(private readonly deps: SiteTabsDeps) {
    this.permissions = new SitePermissions(deps.permissions)
    this.addresses = new Addresses({ ports: () => hubClosed(deps.hub()).ports, urls: () => hubClosed(deps.hub()).urls })
  }

  /** What a page of the hub asks; the page is new to an older app, so each thing is looked at. */
  handle(from: WebContents, ask: TabsAsk): void {
    if (ask.do === 'open') return this.open(from, ask.tab)
    if (ask.do === 'cover') {
      const cover = coverOf(ask.cover)
      if (cover !== undefined) this.deps.stageOf(from)?.cover(cover)
      return
    }
    const live = this.live.get(ask.id)
    if (live === undefined) return
    if (ask.do === 'place') this.place(from, live, ask.box === null ? null : boxOf(ask.box))
    if (ask.do === 'input') for (const input of inputsOf([ask.input]) ?? []) live.tab.input(input)
    if (ask.do === 'draw') live.tab.draw(marksOf(ask.marks), ask.under === null ? null : boxOf(ask.under))
    if (ask.do === 'close') this.close(live)
  }

  async signOut(project: unknown): Promise<boolean> {
    if (typeof project !== 'string' || !PROJECT.test(project)) return false
    const texts = this.deps.texts()
    const { response } = await dialog.showMessageBox({ type: 'question', title: 'Even Keel', message: texts.signOut, detail: texts.signOutHint, buttons: [texts.signOutYes, texts.cancel], defaultId: 0, cancelId: 1, noLink: true })
    if (response !== 0) return false
    const tabs = [...this.live.values()].filter((each) => each.project === project).map((each) => each.tab)
    const back = await Promise.all(tabs.map((tab) => tab.empty()))
    const site = this.sessionOf(project)
    await Promise.all([site.clearStorageData(), site.clearCache(), site.clearAuthCache()])
    this.permissions.forget(project)
    for (const each of back) each()
    return true
  }

  /** Another hub has other projects. */
  closeAll(): void {
    for (const each of [...this.live.values()]) this.close(each)
    this.left.clear()
  }

  private open(from: WebContents, asked: AppTab): void {
    if (!isTabId(asked?.id) || typeof asked.project !== 'string' || !PROJECT.test(asked.project)) return
    let live = this.live.get(asked.id)
    if (live === undefined) {
      const read = readAddress(newestUrl(String(asked.url ?? ''), this.left.get(asked.id)))
      this.left.delete(asked.id)
      live = this.make(asked.id, asked.project, { webPreferences: this.preferences(asked.project) })
      if ('url' in read) live.tab.load(read.url)
    }
    if (!live.viewers.has(from)) {
      live.viewers.add(from)
      const { viewers } = live
      from.once('destroyed', () => viewers.delete(from))
    }
    live.tab.tellAll((news) => this.tellTo(from, asked.id, news))
  }

  private make(id: string, project: string, options: WebContentsViewConstructorOptions): Live {
    const live: Live = {
      project,
      viewers: new Set(),
      stage: null,
      tab: new SiteTab(
        {
          id,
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
          gone: (why) => {
            this.tell(live, { kind: 'gone', why })
            this.close(live)
          },
        },
        options,
      ),
    }
    this.live.set(id, live)
    for (const old of toForget([...this.live.values()].map(({ tab }) => ({ id: tab.id, hidden: tab.hiddenSince })), MAX_TABS)) {
      const forgotten = this.live.get(old)!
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
    this.live.delete(live.tab.id)
    live.tab.close()
    live.stage?.take(live.tab)
    live.stage = null
    for (const each of this.live.values()) {
      const opened = each.tab.opened.filter(({ tab }) => tab !== live.tab)
      if (opened.length === each.tab.opened.length) continue
      each.tab.opened = opened
      each.tab.changed()
    }
  }

  /** A new window of the site is a tab beside it; the site keeps its `window.opener`, which a sign-in in a window needs. */
  private opens(by: Live, { url, disposition }: HandlerDetails): WindowOpenHandlerResponse {
    if (siteOf(url) === null && url !== '' && url !== 'about:blank' && !url.startsWith('blob:')) {
      if (siteMayUse('openExternal', url)) void shell.openExternal(url)
      return { action: 'deny' }
    }
    if (by.tab.opened.length >= MAX_OPENED) {
      by.tab.fail({ code: 'browser.popupFull', params: { limit: MAX_OPENED } })
      return { action: 'deny' }
    }
    return {
      action: 'allow',
      outlivesOpener: true,
      createWindow: (options) => {
        const { webContents } = options as { webContents?: WebContents }
        return this.openBy(by, disposition === 'background-tab', webContents === undefined ? url : null, webContents).contents
      },
    }
  }

  private openBy(by: Live, behind: boolean, url: string | null, webContents?: WebContents): SiteTab {
    const webPreferences = this.preferences(by.project)
    const { tab } = this.make(`app:${randomUUID()}`, by.project, webContents === undefined ? { webPreferences } : { webPreferences, webContents })
    if (url !== null) tab.load(url)
    by.tab.opened = [...by.tab.opened, { tab, behind }]
    by.tab.changed()
    return tab
  }

  private menu(live: Live, params: ContextMenuParams): void {
    const openTab = (url: string) => {
      if (live.tab.opened.length < MAX_OPENED) this.openBy(live, false, url)
      else live.tab.fail({ code: 'browser.popupFull', params: { limit: MAX_OPENED } })
    }
    const answers = this.permissions.answered(live.project, live.tab.contents.getURL())
    showSiteMenu(live.tab, params, this.deps.texts(), openTab, answers, (site, thing, allowed) => this.permissions.change(live.project, site, thing, allowed))
  }

  private preferences(project: string): Electron.WebPreferences {
    return { session: this.sessionOf(project), sandbox: true, contextIsolation: true, nodeIntegration: false, focusOnNavigation: false }
  }

  /** The sign-ins of a project, kept on the disk and apart from every other's. */
  private sessionOf(project: string): Session {
    const known = this.sessions.get(project)
    if (known !== undefined) return known
    const made = session.fromPartition(`persist:site-${project}`)
    this.sessions.set(project, made)
    made.setUserAgent(siteAgent(this.deps.agent()))
    made.setPermissionRequestHandler((contents, permission, answer, details) => {
      const things = thingsAsked(permission, 'mediaTypes' in details ? details.mediaTypes : [])
      if (things.length === 0) return answer(siteMayUse(permission, 'externalURL' in details ? details.externalURL : undefined))
      const site = siteKey(('securityOrigin' in details && details.securityOrigin) || details.requestingUrl, contents.getURL())
      const tab = [...this.live.values()].find((each) => each.tab.contents === contents)?.tab
      if (site === null || tab === undefined) return answer(false)
      const stays = () => !tab.isClosed && siteOf(tab.url) === siteOf(site.split(' ').at(-1)!)
      void this.permissions.request(project, site, things, async () => (await tab.inSight()) && stays(), (question) => (stays() ? this.ask(tab, question) : Promise.resolve(null))).then(answer, () => answer(false))
    })
    // Answers "is it allowed" alone, never a use of the device: that always comes as a request. A yes before the person's
    // own would give the site the addresses of this computer in its network (docs/desktop/tabs.md, "Traps").
    made.setPermissionCheckHandler((contents, permission, origin, { mediaType }) => siteMayUse(permission) || (contents !== null && this.permissions.has(project, siteKey(origin, contents.getURL()), thingsAsked(permission, mediaType === undefined ? [] : [mediaType]))))
    // What a session's own browser never opens (`Addresses`): Even Keel itself, a cloud's metadata, the files of the disk.
    made.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*', 'file:///*'] }, ({ url }, answer) => {
      void this.addresses.placeOf(url, { own: [], allowed: [] }).then(
        (place) => answer({ cancel: place === 'closed' }),
        () => answer({ cancel: true }),
      )
    })
    return made
  }

  private async ask(tab: SiteTab, { site, things }: SiteQuestion): Promise<boolean | null> {
    // Another question may have stood before this one, and the tab has gone out of sight meanwhile.
    if (tab.isClosed || tab.window === null) return null
    const texts = this.deps.texts()
    const [asks = '', over] = site.split(' ').map((origin) => new URL(origin).host)
    const name = over === undefined ? asks : texts.siteInside(asks, over)
    const { response } = await dialog.showMessageBox(tab.window, { type: 'question', title: 'Even Keel', message: texts.siteAsks(name, things), detail: texts.siteAsksHint, buttons: [texts.siteAsksYes, texts.siteAsksNo], defaultId: 1, cancelId: 1, noLink: true })
    return response === 0
  }

  private tell(live: Live, news: AppTabNews): void {
    for (const each of live.viewers) this.tellTo(each, live.tab.id, news)
  }

  private tellTo(viewer: WebContents, id: string, news: AppTabNews): void {
    // Its page may be another site by now: a sign-in in front of the hub.
    if (!viewer.isDestroyed() && siteOf(viewer.getURL()) === this.deps.hub()) viewer.send('page:tabs-news', id, news)
  }
}
