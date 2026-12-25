import { createHash } from 'node:crypto'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Duplex } from 'node:stream'
import { app, dialog, session, type DownloadItem, type Session, type WebContents } from 'electron'
import { Addresses } from '../../src/browser/addresses.js'
import { LocalProxy } from '../../src/browser/local-proxy.js'
import { appAddresses, type AgentPlace } from './agent-tabs.js'
import { siteOf } from './rules.js'
import { siteKey, SitePermissions, thingsAsked, type SiteQuestion } from './site-permissions.js'
import type { SiteTab } from './site-tab.js'
import { hubClosed, siteAgent, siteMayUse } from './tab-rules.js'
import type { Texts } from './texts.js'

/** Whose sign-ins a tab has: `machine` — of the session whose tab it is; `null` — the person's own tab. */
export interface SitePlace {
  project: string
  machine: string | null
}

export interface SiteSessionsDeps {
  hub(): string | null
  texts(): Texts
  /** The app's own name of itself to the sites, before `siteAgent`. */
  agent(): string
  /** The file of what the person let the sites use. */
  permissions: string
  tabOf(contents: WebContents): SiteTab | undefined
  /** A way to the `localhost` of the session's machine. */
  tunnel(place: AgentPlace): Promise<Duplex>
  /** A page of a session's tab gives a file; `contents` — none for a page that has gone. */
  download(item: DownloadItem, contents: WebContents | undefined): void
}

interface Known {
  session: Session
  proxy: LocalProxy | undefined
  /** The proxy is set: before that no page of it may load. */
  ready: Promise<unknown>
}

const PROXY_HOST = '127.0.0.1'
const FOLDER = 'site-'

/** The project's own store, and one more a machine: two machines may have different sites on one port of `localhost`. */
const storeOf = ({ project, machine }: SitePlace): string => `${FOLDER}${project}${machine === null ? '' : `--${createHash('sha256').update(machine).digest('hex').slice(0, 16)}`}`

/** The sign-ins of the sites in the app's tabs, kept on the disk and apart (docs/desktop/tabs.md, docs/browser/app.md). */
export class SiteSessions {
  readonly permissions: SitePermissions
  private readonly known = new Map<string, Known>()
  private readonly own: Pick<Addresses, 'placeOf'>
  private readonly led: Pick<Addresses, 'placeOf'>

  constructor(private readonly deps: SiteSessionsDeps) {
    this.permissions = new SitePermissions(deps.permissions)
    this.own = new Addresses({ ports: () => hubClosed(deps.hub()).ports, urls: () => hubClosed(deps.hub()).urls })
    this.led = appAddresses(() => hubClosed(deps.hub()).urls)
    app.on('login', (event, _contents, _request, asked, answer) => void this.answerProxy(event, asked, answer))
  }

  of(place: SitePlace): Session {
    return this.knownOf(place).session
  }

  /** The session of a tab whose `localhost` is another machine's, once it leads there. */
  async ready(place: AgentPlace): Promise<Session> {
    const known = this.knownOf(place)
    await known.ready
    return known.session
  }

  /** Another hub, or a new sign-in there: the ways to the machines are made again. */
  anew(): void {
    for (const { proxy } of this.known.values()) proxy?.anew()
  }

  /** Forgets every sign-in of the project, those of its sessions on each machine too. */
  async forget(project: string): Promise<void> {
    const own = storeOf({ project, machine: null })
    const mine = (store: string) => store.toLowerCase() === own.toLowerCase() || store.toLowerCase().startsWith(`${own}--`.toLowerCase())
    const stores = new Set([own, ...[...this.known.keys(), ...storesOnDisk()].filter(mine)])
    await Promise.all(
      [...stores].map(async (store) => {
        const site = this.known.get(store)?.session ?? session.fromPartition(`persist:${store}`)
        await Promise.all([site.clearStorageData(), site.clearCache(), site.clearAuthCache()])
      }),
    )
    this.permissions.forget(project)
  }

  private knownOf(place: SitePlace): Known {
    const store = storeOf(place)
    const known = this.known.get(store)
    if (known !== undefined) return known
    const made = session.fromPartition(`persist:${store}`)
    const { machine, project } = place
    const proxy = machine === null ? undefined : new LocalProxy(() => this.deps.tunnel({ machine, project }))
    const ready = proxy === undefined ? Promise.resolve() : proxy.port().then((port) => made.setProxy({ mode: 'fixed_servers', proxyRules: `${PROXY_HOST}:${port}`, proxyBypassRules: '*;<-loopback>' }))
    ready.catch(() => {})
    const entry = { session: made, proxy, ready }
    this.known.set(store, entry)
    this.guard(made, project, machine === null ? this.own : this.led)
    if (machine !== null) made.on('will-download', (_event, item, contents) => this.deps.download(item, contents ?? undefined))
    return entry
  }

  private guard(made: Session, project: string, addresses: Pick<Addresses, 'placeOf'>): void {
    made.setUserAgent(siteAgent(this.deps.agent()))
    made.registerPreloadScript({ type: 'frame', filePath: join(import.meta.dirname, 'site.cjs') })
    made.setPermissionRequestHandler((contents, permission, answer, details) => {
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
    made.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*', 'file:///*'] }, ({ url }, answer) => {
      void addresses.placeOf(url, { own: [], allowed: [] }).then(
        (place) => answer({ cancel: place === 'closed' }),
        () => answer({ cancel: true }),
      )
    })
  }

  private async answerProxy(event: Electron.Event, { isProxy, host, port }: Electron.AuthInfo, answer: (user?: string, password?: string) => void): Promise<void> {
    if (!isProxy || host !== PROXY_HOST) return
    event.preventDefault()
    for (const { proxy } of this.known.values()) if (proxy !== undefined && (await proxy.port()) === port) return answer(proxy.user, proxy.password)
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

/** Those of earlier runs too: a machine whose sessions have opened nothing in this one. */
function storesOnDisk(): string[] {
  try {
    return readdirSync(join(app.getPath('userData'), 'Partitions')).filter((name) => name.startsWith(FOLDER))
  } catch {
    return []
  }
}
