import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { SHARE_LIMIT } from '../sessions/share.js'
import type { Consents } from './consents.js'
import { BrowserRefused, STOPPING } from './engine.js'
import type { AsideTabs } from './host-aside.js'
import { callerOfOwner, readTheme, shutKey } from './host-helpers.js'
import type { SiteSignIns } from './host-sites.js'
import { CLOSE_MS, keepCookies, shutBrowser, startBrowser, type StartHost } from './host-start.js'
import type { BrowsersDeps, Caller, Engine, Running } from './host-types.js'
import { paintTabs } from './host-watch.js'
import { Launcher, StartClock } from './launch.js'
import { RunningBrowsers } from './left.js'
import { settleOsPassword } from './local-state.js'
import type { Tab } from './tab.js'
import { within } from './wait.js'

/** The CLIs give a call about a minute; the rest of a download goes on without it. */
const ENGINE_WAIT_MS = 40_000
/** `dark` or `light`, in the project's profile. */
const THEME_FILE = 'theme'

/** What of `Browsers` the life of a project's browser needs. */
export interface LifeHost {
  deps: BrowsersDeps
  engine: Engine
  consents: Consents
  signIns: SiteSignIns
  aside: AsideTabs
  /** The service is stopping, and no browser starts again. */
  stopped(): boolean
  now(): number
  say(caller: Caller, name: string, event: string): void
}

/** The browsers of the machine's projects, one each: their start and their end. */
export class BrowserLife {
  /** By project. */
  readonly running = new Map<string, Promise<Running>>()
  private readonly closing = new Map<string, Promise<void>>()
  /** By project: when its browser was last at work, or asked to be ready. */
  private readonly usedAt = new Map<string, number>()
  /** By project: the theme its tabs were last watched in (BTN-2441), for those nobody watches. */
  readonly dark = new Map<string, boolean>()
  private readonly left: RunningBrowsers
  private readonly launcher: Launcher
  /** The browsers a service before this one left are ended. */
  readonly cleaned: Promise<void>

  constructor(private readonly host: LifeHost) {
    const { deps } = host
    this.launcher = new Launcher(deps)
    this.left = new RunningBrowsers(join(deps.dir, 'running'), deps.log)
    this.cleaned = this.left.killLeft().catch((error: unknown) => deps.log(`browser: ${(error as Error).message}`))
  }

  /** The files on their way either way; empty at the browser's start. */
  filesOf(project: string): string {
    return join(this.host.deps.dir, 'files', project)
  }

  profileOf(project: string): string {
    return join(this.host.deps.dir, 'profiles', project)
  }

  /** The project's browser is at work, or asked to be ready. */
  used(project: string): void {
    this.usedAt.set(project, this.host.now())
  }

  /** How long the project's browser has not been used. */
  unusedFor(project: string): number {
    return this.host.now() - (this.usedAt.get(project) ?? 0)
  }

  async known(project: string): Promise<Running | undefined> {
    return this.running.get(project)?.catch(() => undefined)
  }

  browserOf(project: string): Promise<Running> {
    const known = this.running.get(project)
    if (known !== undefined) return known
    const starting = this.start(project)
    this.running.set(project, starting)
    starting.catch(() => {
      if (this.running.get(project) === starting) this.running.delete(project)
    })
    return starting
  }

  private async start(project: string): Promise<Running> {
    const { deps, engine, consents, stopped } = this.host
    if (stopped()) throw new BrowserRefused(STOPPING)
    await this.cleaned
    await this.closing.get(project)
    const given = deps.context
    const executable = given === undefined ? await engine.ready(ENGINE_WAIT_MS) : ''
    if (stopped()) throw new BrowserRefused(STOPPING)
    const profile = this.profileOf(project)
    if (given === undefined) {
      mkdirSync(profile, { recursive: true, mode: 0o700 })
      // Left by a browser that was killed; no other can use the profile, so they only stand in the way.
      for (const name of ['SingletonLock', 'SingletonCookie', 'SingletonSocket']) rmSync(join(profile, name), { force: true })
      settleOsPassword(profile)
      const theme = readTheme(join(profile, THEME_FILE))
      if (theme !== undefined) this.dark.set(project, theme)
    }
    // What a browser before this one had on its way: nobody waits for it.
    rmSync(this.filesOf(project), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
    const downloadsPath = join(this.filesOf(project), 'downloads')
    mkdirSync(downloadsPath, { recursive: true, mode: 0o700 })
    const clock = new StartClock()
    try {
      const host: StartHost = {
        deps,
        launcher: this.launcher,
        consents,
        left: this.left,
        now: () => this.host.now(),
        downloadLimit: deps.downloadLimit ?? deps.fileLimit ?? SHARE_LIMIT,
        closed: (project, browser) => void this.closedItself(project, browser),
      }
      return await startBrowser(host, project, { profile, executable, downloadsPath }, clock)
    } finally {
      clock.stop()
    }
  }

  /** The tabs take the theme of who watches one of them, and the profile keeps it. */
  paint(project: string, browser: Running, tab: Tab, dark: boolean): Promise<void> {
    return paintTabs(this.host.deps, this.dark, join(this.profileOf(project), THEME_FILE), project, browser, tab, dark)
  }

  async keepCookies(project: string, browser: Running): Promise<void> {
    await this.host.signIns.look(project, browser)
    await keepCookies(this.host.deps, this.profileOf(project), browser)
  }

  /** Closes the project's browser, then runs `after`; a start meanwhile waits for both. */
  end(project: string, after?: () => void): Promise<void> {
    const starting = this.running.get(project)
    this.running.delete(project)
    const before = this.closing.get(project)
    const work = (async () => {
      await before
      const browser = await starting?.catch(() => undefined)
      if (browser !== undefined) await this.shut(project, browser)
      after?.()
    })()
    const settled = work.catch(() => {}).then(() => {
      if (this.closing.get(project) === settled) this.closing.delete(project)
    })
    this.closing.set(project, settled)
    return work
  }

  /** Every browser is being closed; what is returned ends once each is. */
  endAll(): Promise<void>[] {
    return [...[...this.running.keys()].map((project) => this.end(project)), ...this.closing.values()]
  }

  private async shut(project: string, browser: Running): Promise<void> {
    const { deps, signIns, aside, say } = this.host
    browser.closing = true
    await within(signIns.look(project, browser), CLOSE_MS)
    for (const [owner, tabs] of browser.tabs) for (const name of tabs.keys()) say(callerOfOwner(project, owner), name, 'closed: the browser was closed')
    for (const { owner, name, view } of aside.of(project)) {
      aside.delete(shutKey(project, owner, name))
      view.close()
      say(callerOfOwner(project, owner), name, 'closed: the browser was closed')
    }
    await shutBrowser({ deps, left: this.left }, project, this.profileOf(project), browser)
  }

  /** It crashed, or someone ended its process: the next call starts another. */
  private async closedItself(project: string, browser: Running): Promise<void> {
    if ((await this.known(project)) !== browser) return
    this.running.delete(project)
    this.host.deps.log(`browser: ${project}: it stopped by itself`)
    await browser.recorded
    if (!this.running.has(project)) this.left.drop(project)
  }
}
