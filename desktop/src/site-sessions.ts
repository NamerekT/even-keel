import { readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Duplex } from 'node:stream'
import { app, dialog, session, type DownloadItem, type Session, type WebContents } from 'electron'
import type { Addresses } from '../../src/browser/addresses.js'
import { LocalProxy, MACHINE_HEADER, machineHeader } from '../../src/browser/local-proxy.js'
import type { SignOut, SiteRow } from '../../src/browser/site-book.js'
import { appAddresses, isLed, type AgentPlace } from './agent-tabs.js'
import { CAPTURE_ADDRESS } from './capture-room.js'
import { listLayer } from './list-layer.js'
import { bringOld, dropBrought, isOldStore } from './old-stores.js'
import { siteOf } from './rules.js'
import { SiteBooks } from './site-books.js'
import { siteKey, SitePermissions, thingsAsked, type SiteQuestion } from './site-permissions.js'
import type { SiteTab } from './site-tab.js'
import { hubClosed, siteMayUse } from './tab-rules.js'
import type { Texts } from './texts.js'

export interface SiteSessionsDeps {
  hub(): string | null
  texts(): Texts
  /** The app's own name of itself to the sites (`appAgent`). */
  agent(): string
  /** The file of what the person let the sites use. */
  permissions: string
  /** The setting: the window of a passkey a site opens by itself is held back. */
  holdPasskeys(): boolean
  tabOf(contents: WebContents): SiteTab | undefined
  /** The machine of the session whose tab the page is, by `WebContents.id`. */
  machineOf(contents: number | undefined): string | undefined
  /** A way to the `localhost` of the session's machine. */
  tunnel(place: AgentPlace): Promise<Duplex>
  /** Whether a tab left to the person, by `WebContents.id`, may not open the address: no gate stands over it. */
  barred(contents: number | undefined, url: string): Promise<boolean>
  /** A page gives a file; `contents` — none for a page that has gone. */
  download(item: DownloadItem, contents: WebContents | undefined): void
}

interface Known {
  session: Session
  proxy: LocalProxy
  /** The proxy is set and the sign-ins of earlier versions are here: before that no page of it may load. */
  ready: Promise<unknown>
}

const PROXY_HOST = '127.0.0.1'
const FOLDER = 'site-'
/** The preload of `site.cts`, the answers about passkeys. */
const PASSKEYS = 'passkeys'

const storeOf = (project: string): string => `${FOLDER}${project}`

/**
 * The sign-ins of the sites in the app's tabs, kept on the disk: one store a project, whoever opened the tab and whatever
 * machine its session is on (docs/desktop/tabs.md, docs/browser/app.md).
 */
export class SiteSessions {
  readonly permissions: SitePermissions
  readonly books = new SiteBooks()
  private readonly known = new Map<string, Known>()
  private readonly addresses: Pick<Addresses, 'placeOf'>

  constructor(private readonly deps: SiteSessionsDeps) {
    this.permissions = new SitePermissions(deps.permissions)
    this.addresses = appAddresses(() => hubClosed(deps.hub()).urls)
    dropBrought(partitions())
    app.on('login', (event, _contents, _request, asked, answer) => void this.answerProxy(event, asked, answer))
  }

  of(project: string): Session {
    return this.knownOf(project).session
  }

  /** Resolves once the pages of the project may load. */
  async ready(project: string): Promise<void> {
    await this.knownOf(project).ready
  }

  /** Another hub, or a new sign-in there: the ways to the machines are made again. */
  anew(): void {
    for (const { proxy } of this.known.values()) proxy.anew()
  }

  /** The setting has changed: a page goes by it once loaded anew. */
  passkeys(): void {
    for (const { session: site } of this.known.values()) this.passkeysOf(site)
  }

  /** With the setting off nothing of ours is in the site's own world. */
  private passkeysOf(made: Session): void {
    const held = this.deps.holdPasskeys()
    if (held === made.getPreloadScripts().some(({ id }) => id === PASSKEYS)) return
    if (held) made.registerPreloadScript({ id: PASSKEYS, type: 'frame', filePath: join(import.meta.dirname, 'site.cjs') })
    else made.unregisterPreloadScript(PASSKEYS)
  }

  /** `open` — the pages of the project's tabs now. */
  async sites(project: string, open: readonly WebContents[]): Promise<SiteRow[]> {
    const { session: site, ready } = this.knownOf(project)
    await ready.catch(() => {})
    return this.books.rows(project, site, open)
  }

  /**
   * Signs the project out of some sites; the pages of those are away meanwhile. Out of every site with none kept is the
   * whole store, with what nobody knows was there and what the person let the sites use.
   */
  async signOut(project: string, what: SignOut): Promise<void> {
    const { session: site, ready } = this.knownOf(project)
    // Those of an earlier version, on their way here, would come after.
    await ready.catch(() => {})
    if (!('keep' in what) || what.keep.length > 0) return this.books.signOut(project, site, what)
    await Promise.all([site.clearStorageData(), site.clearCache(), site.clearAuthCache()])
    this.permissions.forget(project)
    this.books.emptied(project)
  }

  private knownOf(project: string): Known {
    const known = this.known.get(project)
    if (known !== undefined) return known
    const store = storeOf(project)
    const made = session.fromPartition(`persist:${store}`)
    const proxy = new LocalProxy((machine) => this.deps.tunnel({ machine, project }))
    const old = storesOnDisk().filter((each) => isOldStore(each, store))
    const ready = Promise.all([
      proxy.port().then((port) => made.setProxy({ mode: 'fixed_servers', proxyRules: `${PROXY_HOST}:${port}`, proxyBypassRules: '*;<-loopback>' })),
      bringOld(made, old, partitions()).catch((error: unknown) => console.log(`the sign-ins of an earlier version were not brought: ${(error as Error).message}`)),
    ])
    ready.catch(() => {})
    const entry = { session: made, proxy, ready }
    this.known.set(project, entry)
    this.guard(made, project, proxy)
    made.on('will-download', (_event, item, contents) => this.deps.download(item, contents ?? undefined))
    return entry
  }

  private guard(made: Session, project: string, proxy: LocalProxy): void {
    made.setUserAgent(this.deps.agent())
    this.passkeysOf(made)
    made.registerPreloadScript({ type: 'frame', filePath: listPreload() })
    made.setPermissionRequestHandler((contents, permission, answer, details) => {
      // Our own capture of the tab (`capture-room.ts`), not a thing the site asks for.
      if (permission === 'display-capture' && 'securityOrigin' in details && details.securityOrigin === CAPTURE_ADDRESS) return answer(true)
      const things = thingsAsked(permission, 'mediaTypes' in details ? details.mediaTypes : [])
      const tab = this.deps.tabOf(contents)
      // On its machine a link to another program opens nothing: no step of the agent opens one here.
      if (things.length === 0) return answer((permission !== 'openExternal' || tab?.byPerson !== false) && siteMayUse(permission, 'externalURL' in details ? details.externalURL : undefined))
      const site = siteKey(('securityOrigin' in details && details.securityOrigin) || details.requestingUrl, contents.getURL())
      if (site === null || tab === undefined) return answer(false)
      const stays = () => !tab.isClosed && siteOf(tab.url) === siteOf(site.split(' ').at(-1)!)
      void this.permissions.request(project, site, things, async () => (await tab.inSight()) && stays(), (question) => (stays() ? this.ask(tab, question) : Promise.resolve(null))).then(answer, () => answer(false))
    })
    // Answers "is it allowed" alone, never a use of the device: that always comes as a request. A yes before the person's
    // own would give the site the addresses of this computer in its network (docs/desktop/tabs.md, "Traps").
    made.setPermissionCheckHandler((contents, permission, origin, { mediaType }) => siteMayUse(permission) || (contents !== null && this.permissions.has(project, siteKey(origin, contents.getURL()), thingsAsked(permission, mediaType === undefined ? [] : [mediaType]))))
    // What a session's own browser never opens (`Addresses`): Even Keel itself, a cloud's metadata, the files of the disk.
    const urls = ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*']
    made.webRequest.onBeforeRequest({ urls: [...urls, 'file:///*'] }, ({ url, webContentsId }, answer) => {
      void Promise.all([this.addresses.placeOf(url, { own: [], allowed: [] }), this.deps.barred(webContentsId, url)]).then(
        ([place, barred]) => {
          const asked = new URL(url)
          const machine = this.deps.machineOf(webContentsId)
          if (machine !== undefined && isLed(asked.hostname)) proxy.asks(asked, machine)
          answer({ cancel: place === 'closed' || barred })
        },
        () => answer({ cancel: true }),
      )
    })
    // One proxy leads to the `localhost` of every machine, and each request says of which.
    made.webRequest.onBeforeSendHeaders({ urls }, ({ url, webContentsId, requestHeaders }, answer) => {
      const machine = isLed(new URL(url).hostname) ? this.deps.machineOf(webContentsId) : undefined
      answer(machine === undefined ? {} : { requestHeaders: { ...requestHeaders, [MACHINE_HEADER]: machineHeader(machine) } })
    })
  }

  private async answerProxy(event: Electron.Event, { isProxy, host, port }: Electron.AuthInfo, answer: (user?: string, password?: string) => void): Promise<void> {
    if (!isProxy || host !== PROXY_HOST) return
    event.preventDefault()
    for (const { proxy } of this.known.values()) if ((await proxy.port()) === port) return answer(proxy.user, proxy.password)
    answer()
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
}

const partitions = (): string => join(app.getPath('userData'), 'Partitions')

/** A preload is a file: this one is made of the browser's own code, so it is written and not built. */
function listPreload(): string {
  const file = join(app.getPath('userData'), 'site-list.cjs')
  writeFileSync(file, listLayer())
  return file
}

function storesOnDisk(): string[] {
  try {
    return readdirSync(partitions()).filter((name) => name.startsWith(FOLDER))
  } catch {
    return []
  }
}
