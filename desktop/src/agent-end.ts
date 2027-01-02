import { join } from 'node:path'
import type { Duplex } from 'node:stream'
import { app, powerMonitor, session, type WebContents } from 'electron'
import type { BrowserContext } from 'playwright-core'
import { AgentTabs, type AgentPlace, type AgentTab, type AgentTabsDeps } from './agent-tabs.js'
import type { AgentAsk } from './channels.js'
import { HubLine } from './hub-line.js'
import { tabsTo } from './hub-tabs.js'
import { tunnelTo } from './hub-tunnel.js'
import { Presence } from './presence.js'
import { chatsOf } from './tab-rules.js'

const LOOK_MS = 15_000

export interface AgentEndDeps {
  hub(): string | null
  /** A window of the app is the one in front. */
  front(): boolean
  context(place: AgentPlace, downloads: string): Promise<BrowserContext>
  /** `AgentTabsDeps.own`. */
  own: NonNullable<AgentTabsDeps['own']>
  came(tab: AgentTab): Promise<void>
  resize: AgentTabsDeps['resize']
  sizeOf: AgentTabsDeps['sizeOf']
  paints: AgentTabsDeps['paints']
  leaves: NonNullable<AgentTabsDeps['leaves']>
  bare: NonNullable<AgentTabsDeps['bare']>
  captures: NonNullable<AgentTabsDeps['captures']>
  /** Sends a page the sessions' tabs that are here. */
  list(to: WebContents): void
}

/** The app as the hub knows it (`docs/browser/app.md`): its line, the tabs of the sessions in it and whether the person is here. */
export class AgentEnd {
  private readonly line: HubLine
  private readonly tabs: AgentTabs
  private readonly presence: Presence
  private readonly pages = new WeakSet<WebContents>()
  private hub: string | null = null

  constructor(private readonly deps: AgentEndDeps) {
    const { defaultSession } = session
    const log = (line: string) => console.log(line)
    this.line = new HubLine({
      // With the cookies of the hub's page: the app has no sign-in of its own.
      ask: (url, init) => defaultSession.fetch(url, { ...init, credentials: 'include', cache: 'no-store' }),
      heard: (down) => {
        this.tabs.take(down)
        if (down.kind === 'hello') this.presence.again()
      },
      log,
    })
    this.tabs = new AgentTabs({
      dir: join(app.getPath('userData'), 'session-tabs'),
      downloadsDir: join(app.getPath('userData'), 'downloads'),
      own: deps.own,
      version: app.getVersion(),
      hub: () => this.hub,
      context: (place, downloads) => deps.context(place, downloads),
      say: (up) => this.line.say(up),
      came: (tab) => void deps.came(tab).catch((error: unknown) => log(`a tab did not get its name: ${(error as Error).message}`)),
      resize: (tab, size) => deps.resize(tab, size),
      sizeOf: (tab) => deps.sizeOf(tab),
      paints: (tab) => deps.paints(tab),
      leaves: (tab, hooks) => deps.leaves(tab, hooks),
      bare: (context, tab, hooks) => deps.bare(context, tab, hooks),
      captures: () => deps.captures(),
      carry: async (channel, watch) => {
        const { hub, cookie } = await this.signedIn()
        return tabsTo(hub, this.id, cookie)(channel, watch)
      },
      log,
    })
    this.presence = new Presence({ idleMs: () => powerMonitor.getSystemIdleTime() * 1_000, front: () => deps.front(), say: (presence) => this.line.say({ kind: 'presence', ...presence }) })
    this.watch()
    this.toHub()
  }

  /** `HubLine.id`: the hub's page names this app by it. */
  get id(): string {
    return this.line.id
  }

  /** The files the tabs of the sessions and the person have taken here. */
  get records(): AgentTabs['records'] {
    return this.tabs.records
  }

  /** The hub is another, or none: the tabs of its sessions go with it. */
  toHub(): void {
    const hub = this.deps.hub()
    if (hub === this.hub) return
    this.hub = hub
    this.tabs.reset()
    this.line.to(hub)
  }

  /** The hub's page came: the person may have signed in just now. */
  pageCame(): void {
    if (!this.line.stands) this.line.anew()
  }

  look(): void {
    this.presence.look()
  }

  handle(from: WebContents, ask: AgentAsk): void {
    if (ask.do === 'list') return this.deps.list(from)
    if (ask.do !== 'chats') return
    if (!this.pages.has(from)) {
      this.pages.add(from)
      const gone = () => this.presence.chats(from, null)
      from.once('destroyed', gone)
      from.on('did-navigate', gone)
    }
    this.presence.chats(from, chatsOf(ask.chats))
  }

  async tunnel(place: AgentPlace): Promise<Duplex> {
    const { hub, cookie } = await this.signedIn()
    return tunnelTo(hub, this.id, place, cookie)
  }

  /** The hub, and the sign-in of its page. */
  private async signedIn(): Promise<{ hub: string; cookie: string }> {
    const { hub } = this
    if (hub === null) throw new Error('the app has no hub')
    const cookies = await session.defaultSession.cookies.get({ url: hub })
    return { hub, cookie: cookies.map(({ name, value }) => `${name}=${value}`).join('; ') }
  }

  private watch(): void {
    setInterval(() => this.look(), LOOK_MS)
    for (const event of ['browser-window-focus', 'browser-window-blur'] as const) app.on(event as 'browser-window-focus', () => this.look())
    // The lock is told of on Windows and macOS alone.
    let [locked, asleep] = [false, false]
    const say = () => this.presence.lock(locked || asleep)
    powerMonitor.on('lock-screen', () => ((locked = true), say()))
    powerMonitor.on('unlock-screen', () => ((locked = false), say()))
    powerMonitor.on('suspend', () => ((asleep = true), say()))
    powerMonitor.on('resume', () => {
      asleep = false
      say()
      // The old line is dead without a word.
      this.line.anew()
    })
  }
}
