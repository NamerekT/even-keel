import { randomUUID } from 'node:crypto'
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { basename, extname, join, relative, sep } from 'node:path'
import type { BrowserContext, Page } from 'playwright-core'
import { fail, NoticeError, type Notice } from '../notice/notice.js'
import { SHARE_LIMIT } from '../sessions/share.js'
import type { Places } from './addresses.js'
import type { Asks } from './asks.js'
import { Capture, captureRoom, type CaptureRoom } from './capture.js'
import { captureFlags } from './capture-page.js'
import { Consents } from './consents.js'
import type { DownloadAct, TabDownload } from './download-list.js'
import { DownloadRecords, type DownloadRecord } from './download-records.js'
import { watchDownloads, type DownloadWatch } from './downloads.js'
import { BrowserEngine, BrowserRefused, STOPPING } from './engine.js'
import { fileInside, NO_FOLDER, withFiles } from './folder.js'
import { Gate, type GateTab, type TabOwner } from './gate.js'
import { gridOf, type Grid, type GridAsk } from './grid.js'
import { Hidden } from './hidden.js'
import { Launcher, pidOf, StartClock } from './launch.js'
import { bringIn, leftOf, type LeftTab } from './left-tab.js'
import { killBrowser, RunningBrowsers } from './left.js'
import { settleOsPassword } from './local-state.js'
import type { Cast, MirrorBatch } from './mirror-shape.js'
import type { TabChannel, TabFrame, TabInput, TabSink, TabTarget } from './live.js'
import type { Motion, MotionAsk } from './motion.js'
import { OwnerTabs } from './owner-tabs.js'
import { watchState } from './page-state.js'
import { Patience } from './patience.js'
import { KEEP_PROPERTIES } from './mirror-states.js'
import { guardPipe, LIMITS } from './pipe.js'
import type { SecretAnswer } from './secret-answer.js'
import { refusalOf, shownAddress, tabLine } from './tab-log.js'
import { isPageFile, SessionFiles } from './session-files.js'
import type { SiteRules } from './sites.js'
import { reasonOf, type Step } from './steps.js'
import { addressOf, Tab, type Look, type Shot } from './tab.js'
import type { UnshownPage } from './unshown.js'
import { within } from './wait.js'
import { watchPage } from './watch.js'

export const TABS_EACH = 8
/** A tab with no call for this long is closed, and a browser with no tab for this long. */
export const IDLE_MS = 15 * 60_000
const SWEEP_MS = 30_000
/** A session missing from two looks in a row has ended: one look may fall into its restart. */
const MISSED_LOOKS = 2
const CLOSE_MS = 5_000
/** The CLIs give a call about a minute; the rest of a download goes on without it. */
const ENGINE_WAIT_MS = 40_000
const COOKIES_FILE = 'session-cookies.json'
/** `dark` or `light`, in the project's profile. */
const THEME_FILE = 'theme'
const PROJECT = /^[\w-]+$/
/** The turn of a caller's grids; no tab can have this name. */
const GRID = '(grid)'
/** The turn of the files a person opens. */
const SHOWN = '(shown)'
const NAME = /^[\p{L}\p{N}._-]{1,40}$/u

/** Whose tabs a call sees: a task's sessions, or a project chat's. */
export interface Caller {
  project: string
  task?: string
  chat?: string
}

export interface BrowsersDeps {
  /** `state/browser`: the engine, a profile a project, the files of running browsers. */
  dir: string
  /** The environment of the browser and of the engine's download: the service's, without the credentials. */
  env: () => NodeJS.ProcessEnv
  /** The tasks and chats whose sessions live; `undefined` — not read yet. */
  live: () => ReadonlySet<string> | undefined
  log: (line: string) => void
  /** `problem()` or the consents changed. */
  onChange: () => void
  /** What a page may open and send without a person (`docs/browser/consent.md`); read at every request. */
  addresses: Places
  rules: (project: string) => SiteRules
  /** What waits for a yes at all, by its kind. */
  asks: () => Asks
  /** The words on a button that wait for a yes. */
  risky: () => readonly string[]
  /** The chain runs without a person: a task's session is refused at once. */
  unattended: () => boolean
  /** A kept secret for a tab to type on an origin (`docs/browser/secrets.md`): the hub's answer. */
  secret: (owner: TabOwner, name: string, origin: string) => Promise<SecretAnswer>
  /** The folder of the caller's session: its files go to the pages, and theirs come there (`docs/browser/files.md`). */
  folder: (caller: Caller) => string | undefined
  /** The largest file either way (tests). */
  fileLimit?: number
  /** The largest file a page gives, where it is not `fileLimit`. */
  downloadLimit?: number
  /** The files the tabs have taken; none — kept in `dir`. Several `Browsers` of one computer share it. */
  records?: DownloadRecords
  /** The longest message of the browser that is read (tests). */
  messageLimit?: number
  /** How long a call waits for a person (tests). */
  consentWaitMs?: number
  now?: () => number
  engine?: Engine
  /** The project's browser in place of a launched one: the pages of the desktop app (`docs/browser/app.md`), whose profile is not ours. */
  context?: (project: string, downloadsPath: string) => Promise<BrowserContext>
  /** The page that captures the pages of `context`; none — they are watched as pictures. */
  captures?: () => Promise<CaptureRoom>
  /** The callers whose tabs in the desktop app show page files of this machine, as `callerKey`. */
  shownElsewhere?: () => ReadonlySet<string>
  /** Gives a page of `context` the size of who watches it; `false` — it keeps its own. None — the size is the browser's to set. */
  resize?: (tab: Tab, size: { width: number; height: number }) => boolean
  /** The size a page of `context` stands at; `undefined` — not known. */
  sizeOf?: (tab: Tab) => { width: number; height: number } | undefined
  /** A tab of `context` takes the theme of who watches it; `false` — it has one of its own. None — no tab of `context` does. */
  paints?: (tab: Tab) => boolean
  /** A tab came, one a page opened too: the desktop app shows it itself. */
  onTab?: (caller: Caller, tab: Tab, tabs: OwnerTabs) => void
  /** Where the `tab:` lines go instead of `log`: the desktop app sends them on to the hub. */
  tabLog?: (line: string) => void
}

type Engine = Pick<BrowserEngine, 'ready' | 'want' | 'problem' | 'installed' | 'close'>

type Cookies = Awaited<ReturnType<BrowserContext['cookies']>>

interface Running {
  context: BrowserContext
  /** A blank page nobody sees: the browser stays while its tabs come and go. */
  anchor: Page | undefined
  hidden: Hidden
  capture: Capture | undefined
  /** The page its captures live in: no session's, and none sees it. */
  behind: Page | undefined
  gate: Gate
  downloads: DownloadWatch
  /** By owner, then by the tab's name. */
  tabs: Map<string, OwnerTabs>
  pid: number | undefined
  /** Its file is written, or cannot be. */
  recorded: Promise<void>
  cookies: string
  /** Its tabs close with it, and that is told already. */
  closing?: boolean
}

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
  private readonly left: RunningBrowsers
  private readonly pages = new SessionFiles()
  private readonly running = new Map<string, Promise<Running>>()
  private readonly closing = new Map<string, Promise<void>>()
  /** The last call on each tab: calls on one tab go in turn. */
  private readonly turns = new Map<string, Promise<unknown>>()
  private readonly calls = new Map<string, number>()
  private readonly missed = new Map<string, number>()
  /** By project: when its browser was last at work, or asked to be ready. */
  private readonly usedAt = new Map<string, number>()
  /** The tabs the person closed (`shutKey`), for their agent to hear it was them: a browser with no tab left may be gone by then. */
  private readonly shutByPerson = new Set<string>()
  /** By project: the theme its tabs were last watched in (BTN-2441), for those nobody watches. */
  private readonly dark = new Map<string, boolean>()
  private timer: NodeJS.Timeout | undefined
  private readonly launcher: Launcher
  private stopped = false
  private readonly cleaned: Promise<void>

  constructor(private readonly deps: BrowsersDeps) {
    this.engine = deps.engine ?? new BrowserEngine({ dir: join(deps.dir, 'engine'), env: deps.env, log: deps.log, onChange: deps.onChange })
    this.launcher = new Launcher(deps)
    this.consents = new Consents({ changed: deps.onChange, log: deps.tabLog ?? deps.log })
    this.records = deps.records ?? new DownloadRecords(deps.dir)
    // Records shared by several are heard by whoever shares them.
    this.unheard = deps.records === undefined ? this.records.onChange(deps.onChange) : () => {}
    this.patience = new Patience(deps.consentWaitMs)
    this.left = new RunningBrowsers(join(deps.dir, 'running'), deps.log)
    this.cleaned = this.left.killLeft().catch((error: unknown) => deps.log(`browser: ${(error as Error).message}`))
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
    this.usedAt.set(project, this.now())
    this.browserOf(project).catch(() => {})
  }

  async open(caller: Caller, name: string, url: string): Promise<string> {
    const address = addressOf(url)
    return this.openAt(caller, name, async () => address)
  }

  /** Opens a page file of the session's folder; the files beside it work, the way out of its folder does not. */
  openFile(caller: Caller, name: string, file: string): Promise<string> {
    return this.openAt(caller, name, () => this.fileAddress(caller, file))
  }

  /** The address this machine serves a page file of the session's folder at. */
  async fileAddress(caller: Caller, file: string): Promise<string> {
    const folder = this.deps.folder(caller)
    if (folder === undefined) throw new BrowserRefused(NO_FOLDER)
    const found = await fileInside(folder, file)
    if (found === 'outside') throw new BrowserRefused(`${file} is outside this session's folder, and only its files are opened`)
    if (found === 'gone') throw new BrowserRefused(`there is no file ${file}`)
    if (!isPageFile(found.path)) throw new BrowserRefused(`${file} is no page: the browser opens .html, .htm, .xhtml and .svg files`)
    return this.pages.addressOf(`${caller.project}/${ownerOf(caller)}`, found.path)
  }

  /** Of `files`, the page files of the session's folder that no tab of the caller here shows, each with its address; none without a browser on the machine. */
  async unshown(caller: Caller, files: readonly string[]): Promise<Array<UnshownPage & { address: string }>> {
    const folder = this.deps.folder(caller)
    if (this.stopped || folder === undefined || this.engine.installed() === undefined) return []
    const root = await realpath(folder).catch(() => folder)
    const owner = ownerOf(caller)
    const tabs = (await this.known(caller.project))?.tabs.get(owner)
    const pages = new Map<string, UnshownPage & { address: string }>()
    for (const named of files) {
      const found = await fileInside(folder, named)
      if (typeof found === 'string' || !isPageFile(found.path)) continue
      const address = await this.pages.addressOf(`${caller.project}/${owner}`, found.path)
      if (tabs !== undefined && tabShowing(tabs, address) !== undefined) continue
      pages.set(found.path, { path: found.path, file: relative(root, found.path).split(sep).join('/'), address })
    }
    return [...pages.values()]
  }

  /** Whether the caller has an open tab of this name here. */
  async has(caller: Caller, name: string): Promise<boolean> {
    const tab = (await this.known(caller.project))?.tabs.get(ownerOf(caller))?.get(name)
    return tab !== undefined && !tab.closed
  }

  /** Gives a tab up to the desktop app (BTN-2365): it closes at once, and a call at work in it ends there. */
  async leave({ name, ...caller }: TabTarget): Promise<LeftTab> {
    const tabs = (await this.known(caller.project))?.tabs.get(ownerOf(caller))
    const tab = tabs?.get(name)
    if (tabs === undefined || tab === undefined || tab.closed) throw fail('browser.noTab', { name })
    const left = await leftOf(tab.page)
    tab.abandon()
    tabs.delete(name)
    await tab.close()
    this.say(caller, name, 'closed here: moved to the desktop app')
    return left
  }

  /**
   * Opens a session's page file for the person (BTN-2211): in the tab that shows it already, or in a new one named by
   * the file; the tab's name. Throws a notice, and downloads no browser: the page has a way to show the file without one.
   */
  async show({ name: _, ...caller }: TabTarget, file: string): Promise<string> {
    this.installed()
    const path = await this.personPage(caller, file)
    try {
      return await this.inTurn(caller, SHOWN, async (owner) => {
        const address = await this.pages.addressOf(`${caller.project}/${owner}`, path)
        const tabs = tabsOf(await this.browserOf(caller.project), owner)
        const shown = tabShowing(tabs, address)
        if (shown === undefined && tabs.size >= TABS_EACH) throw fail('browser.tabsFull', { limit: TABS_EACH })
        const name = shown ?? nameFor(path, tabs)
        await this.openAt(caller, name, async () => address, 'the person')
        return name
      })
    } catch (error) {
      throw error instanceof BrowserRefused ? fail('browser.notOpened', { file }, { detail: error.message }) : error
    }
  }

  /** The address of a page file of the session's folder for a tab of the person (BTN-2566); throws a notice. */
  async personAddress(caller: Caller, file: string): Promise<string> {
    const path = await this.personPage(caller, file)
    return this.pages.addressOf(`${caller.project}/${ownerOf(caller)}`, path)
  }

  /** The real path of a page file of the session's folder a person asks for; throws a notice. */
  private async personPage(caller: Caller, file: string): Promise<string> {
    const folder = this.deps.folder(caller)
    if (folder === undefined) throw fail('browser.noFolder', {})
    const found = await fileInside(folder, file)
    if (found === 'outside') throw fail('browser.fileOutside', { file })
    if (found === 'gone') throw fail('browser.noFile', { file })
    if (!isPageFile(found.path)) throw fail('browser.notPage', { file })
    return found.path
  }

  /**
   * Opens a tab for the person (BTN-2221): an address in the tab `name` or in a new one, an empty tab without it. Their own
   * address asks nobody. It does not wait for the page: whoever watches the tab sees how it goes. Throws a notice.
   * `left` — the tab stood on a session's machine, and its site has the sign-in from there. `lasts` — the tab is the
   * person's for as long as they want it: it is not closed for being idle, and one that is open already stays as it is.
   */
  async openFor({ name, ...caller }: TabTarget, url: string | null, { left, lasts = false }: { left?: LeftTab; lasts?: boolean } = {}): Promise<string> {
    this.installed()
    if (name !== '' && !NAME.test(name)) throw fail('browser.noTab', { name })
    try {
      return await this.inTurn(caller, SHOWN, async (owner) => {
        const browser = await this.browserOf(caller.project)
        const tabs = tabsOf(browser, owner)
        let tab = tabs.get(name)
        let again = false
        if (tab?.closed === true) {
          again = true
          tabs.delete(name)
          await tab.close()
          tab = undefined
        }
        if (tab !== undefined && lasts) return tab.name
        if (tab === undefined) {
          if (tabs.size >= TABS_EACH) throw fail('browser.tabsFull', { limit: TABS_EACH })
          tab = this.keep(browser, caller, name === '' ? freeName('tab', tabs) : name, await browser.context.newPage(), { lasts })
          await tab.guard.ready
          const what = url === null ? 'empty' : browser.hidden.scrub(shownAddress(url))
          this.say(caller, tab.name, `opened ${this.where} by the person${again ? ' again' : ''}${left !== undefined && !lasts ? ', moved from the machine' : ''}: ${what}`)
        }
        tab.usedAt = this.now()
        if (url !== null) {
          const address = { kind: 'url' as const, url }
          tab.person.came([address])
          const { person, page } = tab
          const brought = left === undefined ? undefined : await bringIn(page, left)
          void person
            .does(address)
            .then(() => (brought === undefined ? undefined : page.waitForLoadState('domcontentloaded')))
            .catch(() => {})
            .finally(brought)
        }
        return tab.name
      })
    } catch (error) {
      const why = error instanceof NoticeError ? error.message : error instanceof BrowserRefused ? error.message : reasonOf(error)
      this.say(caller, name === '' ? '-' : name, `did not open ${this.where} for the person: ${refusalOf(why)}`)
      if (error instanceof NoticeError) throw error
      throw fail('browser.tabNotOpened', {}, { detail: why })
    }
  }

  private get where(): string {
    return this.deps.context === undefined ? 'on the machine' : 'in the app'
  }

  private say(caller: Caller, name: string, event: string): void {
    ;(this.deps.tabLog ?? this.deps.log)(tabLine(caller, name, event))
  }

  private installed(): void {
    const cause = this.engine.problem()
    if (this.engine.installed() === undefined || cause !== undefined) throw fail('browser.noEngine', {}, cause === undefined ? {} : { cause })
  }

  private openAt(caller: Caller, name: string, addressFor: (owner: string) => Promise<string>, by = 'the session'): Promise<string> {
    const since = Date.now()
    return this.turn(caller, name, async (owner) => {
      const address = await addressFor(owner)
      const browser = await this.browserOf(caller.project)
      const tabs = tabsOf(browser, owner)
      let tab = tabs.get(name)
      if (tab === undefined) {
        if (tabs.size >= TABS_EACH) throw new BrowserRefused(`at most ${TABS_EACH} tabs are open at once: close one (${[...tabs.keys()].join(', ')}) or open the address in it`)
        const page = await browser.context.newPage().catch(() => undefined)
        if (page === undefined) throw new BrowserRefused('the browser stopped meanwhile: open the address again')
        tab = this.keep(browser, caller, name, page)
        this.say(caller, name, `opened ${this.where} by ${by}: ${browser.hidden.scrub(shownAddress(address))}`)
      }
      const opened = tab
      return this.patience.run(opened, { what: JSON.stringify(['open', address]), since, told: (text: string) => text }, () => this.used(opened, () => opened.open(address)))
    })
  }

  /** The files the tabs of this computer have taken, as the page lists them. */
  downloads(): TabDownload[] {
    return this.records.list()
  }

  /** A file a tab of the chat took, still where it was saved, for the person. */
  async download(project: string, chat: string, id: string): Promise<{ path: string; name: string }> {
    const saved = this.recordOf(project, chat, id)
    const found = saved?.path === undefined || saved.root === undefined ? 'gone' : await fileInside(saved.root, saved.path)
    if (saved === undefined || typeof found === 'string') throw fail('browser.fileGone', {})
    return { path: found.path, name: saved.name }
  }

  /** The person stops a file on its way, or takes one that did not come again. */
  async actDownload(project: string, chat: string, id: string, act: DownloadAct): Promise<void> {
    const control = this.recordOf(project, chat, id) === undefined ? undefined : this.records.control(id)
    if (control === undefined) throw fail('browser.fileGone', {})
    if (act === 'cancel') control.cancel()
    else await control.retry()
  }

  private recordOf(project: string, chat: string, id: string): DownloadRecord | undefined {
    const record = this.records.find(id)
    return record?.project === project && record.chat === chat ? record : undefined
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
      const { context, hidden, gate } = await this.browserOf(caller.project)
      const whose = gateOwner(caller, owner, GRID)
      const why = await gate.unasked(url, whose)
      if (why !== undefined) throw new BrowserRefused(`${url} did not open: ${why}`)
      return gridOf(context, hidden, { ...ask, url, steps }, (page) => gate.addSilent(page, whose))
    })
  }

  /** The caller's tabs, one line each. */
  async list(caller: Caller): Promise<string[]> {
    const owner = ownerOf(caller)
    const tabs = (await this.known(caller.project))?.tabs.get(owner)
    return Promise.all([...(tabs?.values() ?? [])].map((tab) => tab.line()))
  }

  async closeTab(caller: Caller, name: string, why = 'by the session'): Promise<void> {
    // A call of the tab may wait for a person, and this one for its turn after it.
    ;(await this.known(caller.project))?.tabs.get(ownerOf(caller))?.get(name)?.abandon()
    return this.turn(caller, name, async (owner) => {
      const tabs = (await this.known(caller.project))?.tabs.get(owner)
      const tab = tabs?.get(name)
      if (tab === undefined) throw missing(name, tabs, this.shutByPerson.has(shutKey(caller.project, owner, name)))
      tabs!.delete(name)
      await tab.close()
      this.say(caller, name, `closed ${why}`)
    })
  }

  /** Closes a tab for the person (BTN-2390); one that is gone already is no failure. */
  async closeFor({ name, ...caller }: TabTarget, why = 'by the person'): Promise<void> {
    const tabs = (await this.known(caller.project))?.tabs.get(ownerOf(caller))
    if (tabs?.has(name) !== true) return
    this.shutByPerson.add(shutKey(caller.project, ownerOf(caller), name))
    await this.closeTab(caller, name, why).catch((error: unknown) => {
      if (tabs.has(name)) throw error
    })
  }

  /**
   * The tab's picture and a person's input into it (BTN-2208), beside the agent's calls: a call may take half a minute.
   * A watched tab is not idle. Throws a notice for the person, not a word for the agent.
   */
  async watch(caller: Caller, name: string, sink: TabSink, cast?: Cast): Promise<TabChannel> {
    const browser = await this.known(caller.project)
    const tabs = browser?.tabs.get(ownerOf(caller))
    const tab = tabs?.get(name)
    if (browser === undefined || tabs === undefined || tab === undefined || tab.closed) throw fail('browser.noTab', { name })
    tab.watchers++
    const viewer = Symbol()
    let left = false
    const ends: Array<() => void> = []
    const leave = () => {
      if (left) return
      left = true
      for (const end of ends) end()
      tab.watchers--
      // With another at the tab still: a button this one held would keep it from the agent for good.
      tab.drive.left()
      tab.places.left(viewer)
      tab.usedAt = this.now()
    }
    const shown = (event: string) => this.say(caller, name, event)
    const frame = (next: TabFrame) => {
      tab.places.moved()
      return sink.frame(next)
    }
    const mirror = (batch: MirrorBatch | null) => {
      tab.places.moved()
      return sink.mirror?.(batch) ?? Promise.resolve()
    }
    const { resize } = this.deps
    const before = async (input: TabInput) => {
      tab.places.take(input, viewer)
      if (input.kind === 'size' && resize?.(tab, input) === false) return true
      return tab.person.does(input)
    }
    try {
      const paint = (dark: boolean) => this.paint(caller.project, browser, tab, dark)
      const verify = { log: (line: string) => shown(browser.hidden.scrub(line)), exact: (address: string, exact: boolean) => tab.person.mirrored(address, exact) }
      const channel = await watchPage(tab.page, name, { frame, mirror, video: (piece) => sink.video?.(piece) ?? Promise.resolve(), ended: (why) => sink.ended(why) }, leave, before, { verify, hidden: browser.hidden, shown, sized: resize !== undefined, sizeOf: () => this.deps.sizeOf?.(tab), paint, ...(browser.capture !== undefined && { capture: browser.capture }), ...(cast !== undefined && { cast }) })
      if (!left) {
        ends.push(tab.files.onChange(() => sink.files(tab.files.state())))
        ends.push(tab.onResized(() => channel.resized()))
        ends.push(
          tab.places.onPicked((picked, jpeg, why) => {
            if (why !== undefined) shown(`a place was not picked: ${why}`)
            sink.place(picked, jpeg)
          }),
        )
        sink.files(tab.files.state())
        const end = await watchState(tab.page, tab, tabs, (state) => sink.page(state))
        if (left) end()
        else ends.push(end)
      }
      return {
        input: (batch) => {
          tab.person.came(batch)
          channel.input(batch)
        },
        upload: ({ ask, name: file, size }, body) => tab.files.upload(ask, file, size, body),
        choose: (ask, ids) => {
          tab.drive.took()
          return tab.files.choose(ask, ids)
        },
        cast: (next) => channel.cast(next),
        key: () => channel.key(),
        asset: (url) => channel.asset(url),
        close: () => channel.close(),
      }
    } catch (error) {
      leave()
      throw tab.closed ? fail('browser.noTab', { name }) : error
    }
  }

  /** A person watches `tab` in this theme: the tabs of the project nobody watches take it too, and the ones to come. */
  private async paint(project: string, browser: Running, tab: Tab, dark: boolean): Promise<void> {
    // The app's own pages follow the app's theme: only a tab drawn aside takes another's.
    if (this.deps.context !== undefined) {
      if (this.deps.paints?.(tab) === true) await tab.paint(dark)
      return
    }
    if (this.dark.get(project) !== dark) {
      this.dark.set(project, dark)
      try {
        writeFileSync(join(this.profileOf(project), THEME_FILE), dark ? 'dark' : 'light', { mode: 0o600 })
      } catch {
        // The profile is gone: the theme stays for this run only.
      }
    }
    const others = [...browser.tabs.values()].flatMap((tabs) => [...tabs.values()]).filter((each) => each !== tab && each.watchers === 0)
    await Promise.all([tab, ...others].map((each) => each.paint(dark)))
  }

  /** Every sign-in of the project on this machine goes: its browser is closed and its profile deleted. */
  async signOut(project: string): Promise<void> {
    if (!PROJECT.test(project)) return
    const profile = this.profileOf(project)
    await this.end(project, () => rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }))
    this.deps.log(`browser: ${project}: signed out everywhere`)
  }

  /** Closes idle tabs and those of ended sessions, then the browsers that have stood without any for `IDLE_MS`. */
  async sweep(): Promise<void> {
    const live = this.deps.live()
    for (const [project, starting] of [...this.running]) {
      const browser = await starting.catch(() => undefined)
      if (browser === undefined) continue
      if ([...browser.tabs.values()].some((tabs) => tabs.size > 0)) this.usedAt.set(project, this.now())
      for (const [owner, tabs] of [...browser.tabs]) {
        // A call that waits for a person is no sign of a session that lives.
        if (this.calls.has(`${project}/${owner}`) && ![...tabs.values()].some((tab) => tab.guard.held)) continue
        const gone = this.goneFor(`${project}/${owner}`, live === undefined || live.has(owner.slice(owner.indexOf(':') + 1)))
        for (const [name, tab] of [...tabs]) {
          if (!gone && !tab.closed && (tab.lasts || tab.watchers > 0 || tab.guard.held || this.now() - tab.usedAt < IDLE_MS)) continue
          const why = tab.closed ? 'its page is gone' : gone ? 'its session ended' : `idle for ${IDLE_MS / 60_000} minutes`
          tabs.delete(name)
          await tab.close()
          this.say(callerOfOwner(project, owner), name, `closed: ${why}`)
        }
        if (tabs.size === 0) browser.tabs.delete(owner)
      }
      const busy = [...this.calls.keys()].some((each) => each.startsWith(`${project}/`))
      if (busy || this.running.get(project) !== starting) continue
      // The desktop app's own is no process to spare a start of.
      const idle = this.deps.context === undefined ? IDLE_MS : 0
      if (browser.tabs.size === 0 && this.now() - (this.usedAt.get(project) ?? 0) >= idle) {
        await this.end(project)
        continue
      }
      // A page may open one that is nobody's popup: no session can reach it.
      const kept = new Set([browser.anchor, browser.behind, ...[...browser.tabs.values()].flatMap((tabs) => [...tabs.values()].map((tab) => tab.page))])
      for (const page of browser.context.pages()) if (!kept.has(page)) void page.close().catch(() => {})
      await this.keepCookies(project, browser)
    }
    const owners = new Set(this.calls.keys())
    for (const [project, starting] of [...this.running]) {
      const browser = await starting.catch(() => undefined)
      for (const owner of browser?.tabs.keys() ?? []) owners.add(`${project}/${owner}`)
    }
    const elsewhere = this.deps.shownElsewhere?.()
    const shown = (owner: string) => {
      const [project, whose] = owner.split(/\/(?:task|chat):/) as [string, string]
      return elsewhere?.has(`${project}/${whose}`) === true && live?.has(whose) !== false
    }
    this.pages.keep((owner) => owners.has(owner) || this.calls.has(owner) || shown(owner))
  }

  /** Every browser is closed, and none starts again. */
  async close(): Promise<void> {
    this.stopped = true
    this.unheard()
    this.records.flush()
    clearInterval(this.timer)
    this.timer = undefined
    await Promise.all([this.cleaned, this.engine.close(), this.pages.close(), ...[...this.running.keys()].map((project) => this.end(project)), ...this.closing.values()])
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  private get fileLimit(): number {
    return this.deps.fileLimit ?? SHARE_LIMIT
  }

  /** The files on their way either way; empty at the browser's start. */
  private filesOf(project: string): string {
    return join(this.deps.dir, 'files', project)
  }

  private profileOf(project: string): string {
    return join(this.deps.dir, 'profiles', project)
  }

  /** Whether the owner's session has been missing for `MISSED_LOOKS` looks. */
  private goneFor(owner: string, here: boolean): boolean {
    const missed = here ? 0 : (this.missed.get(owner) ?? 0) + 1
    if (missed === 0 || missed >= MISSED_LOOKS) this.missed.delete(owner)
    else this.missed.set(owner, missed)
    return missed >= MISSED_LOOKS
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
      const tabs = (await this.known(caller.project))?.tabs.get(owner)
      const tab = tabs?.get(name)
      if (tab === undefined) throw missing(name, tabs, this.shutByPerson.has(shutKey(caller.project, owner, name)))
      if (tab.closed) {
        tabs!.delete(name)
        throw new BrowserRefused(`tab ${name} closed or crashed: open the address again`)
      }
      return this.patience.run(tab, { what: JSON.stringify(what), since, ...(told !== undefined && { told }) }, () => this.used(tab, () => work(tab)))
    })
  }

  private async turn<T>(caller: Caller, name: string, work: (owner: string) => Promise<T>): Promise<T> {
    if (!NAME.test(name)) throw new BrowserRefused('a tab name is up to 40 letters, digits, dots, dashes and underscores')
    return this.inTurn(caller, name, work)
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
      this.usedAt.set(caller.project, this.now())
      const left = this.calls.get(whose)! - 1
      if (left === 0) this.calls.delete(whose)
      else this.calls.set(whose, left)
    }
  }

  private async known(project: string): Promise<Running | undefined> {
    return this.running.get(project)?.catch(() => undefined)
  }

  private browserOf(project: string): Promise<Running> {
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
    if (this.stopped) throw new BrowserRefused(STOPPING)
    await this.cleaned
    await this.closing.get(project)
    const given = this.deps.context
    const executable = given === undefined ? await this.engine.ready(ENGINE_WAIT_MS) : ''
    if (this.stopped) throw new BrowserRefused(STOPPING)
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
      return await this.startOn(project, { profile, executable, downloadsPath }, clock)
    } finally {
      clock.stop()
    }
  }

  private async startOn(project: string, { profile, executable, downloadsPath }: { profile: string; executable: string; downloadsPath: string }, clock: StartClock): Promise<Running> {
    const given = this.deps.context
    const context = given === undefined ? await this.launcher.launch(project, { profile, executable, downloadsPath, flags: captureFlags(join(this.deps.dir, 'capture')) }, clock) : await given(project, downloadsPath)
    const { addresses, rules, asks, risky, unattended, secret } = this.deps
    const hidden = new Hidden()
    let gate: Gate
    let downloads: DownloadWatch
    try {
      const longest = this.deps.messageLimit ?? LIMITS.message
      if (given === undefined) guardPipe(context, () => this.deps.log(`browser: ${project}: ended, a page made it send a message longer than ${longest / 1024 / 1024} MB`), longest)
      clock.step('downloads')
      downloads = await watchDownloads(context, downloadsPath, this.deps.downloadLimit ?? this.fileLimit)
      await context.addInitScript({ content: KEEP_PROPERTIES })
      clock.step('gate')
      gate = await Gate.on(context, { addresses, consents: this.consents, rules: () => rules(project), asks, words: risky, unattended, now: () => this.now(), secret, scrub: (text) => hidden.scrub(text) })
    } catch (error) {
      this.deps.log(`browser: ${project}: it did not start: stopped at ${clock.at} after ${clock.told()}: ${reasonOf(error)}`)
      // A browser nobody watches opens nothing.
      await within(context.close().catch(() => {}), CLOSE_MS)
      throw error
    }
    clock.step('cookies')
    const saved = given === undefined ? readCookies(join(profile, COOKIES_FILE)) : []
    if (saved.length > 0) await context.addCookies(saved).catch(() => this.deps.log(`browser: ${project}: the kept session cookies were not taken`))
    const pid = await pidOf(context)
    const browser: Running = {
      context,
      anchor: context.pages()[0],
      hidden,
      capture:
        given === undefined
          ? new Capture(() => captureRoom(context, (page) => (browser.behind = page)), this.deps.log)
          : this.deps.captures && new Capture(this.deps.captures, this.deps.log),
      behind: undefined,
      gate,
      downloads,
      tabs: new Map(),
      pid,
      recorded: pid === undefined ? Promise.resolve() : this.left.write(project, pid).catch(() => {}),
      cookies: JSON.stringify(saved),
    }
    context.on('close', () => void this.closedItself(project, browser))
    this.deps.log(`browser: ${project}: started${pid === undefined ? '' : `, pid ${pid}`}, in ${clock.told()}`)
    return browser
  }

  private keep(browser: Running, caller: Caller, name: string, page: Page, { opener, lasts = false }: { opener?: GateTab; lasts?: boolean } = {}): Tab {
    const owner = ownerOf(caller)
    const guard = browser.gate.add(page, gateOwner(caller, owner, name), opener)
    const tab: Tab = new Tab(name, page, browser.hidden, undefined, guard, {
      folder: () => this.deps.folder(caller),
      staging: join(this.filesOf(caller.project), 'uploads', randomUUID()),
      downloads: browser.downloads,
      limit: this.fileLimit,
      downloadLimit: this.deps.downloadLimit ?? this.fileLimit,
      records: this.records,
      whose: { project: caller.project, chat: caller.task ?? caller.chat ?? '' },
      // `tab` is there by the time a page gives a file.
      by: (): 'agent' | 'person' => (tab.drive.driver === 'person' ? 'person' : 'agent'),
      keeps: this.deps.context !== undefined,
    })
    tab.lasts = lasts
    tab.usedAt = this.now()
    const dark = this.dark.get(caller.project)
    if (dark !== undefined) void tab.paint(dark)
    if (opener !== undefined) tab.openedBy = opener.persons ? 'person' : 'agent'
    const tabs = tabsOf(browser, owner)
    tabs.set(name, tab)
    this.shutByPerson.delete(shutKey(caller.project, owner, name))
    page.on('close', () => {
      if (tabs.get(name) !== tab) return
      tabs.delete(name)
      if (!browser.closing) this.say(caller, name, 'closed: its page closed by itself, by the app or in a crash')
    })
    page.on('popup', (popup) => {
      if (tabs.size >= TABS_EACH) {
        tab.note(`the page opened one more tab, which was closed: at most ${TABS_EACH} are open at once`)
        tab.person.noRoom(TABS_EACH)
        return void popup.close().catch(() => {})
      }
      let number = 1
      while (tabs.has(`popup-${number}`)) number++
      this.keep(browser, caller, `popup-${number}`, popup, { opener: guard, lasts })
      this.say(caller, `popup-${number}`, `opened ${this.where} by the page, from tab ${name}`)
      tab.note(`the page opened a new tab: popup-${number}`)
    })
    this.deps.onTab?.(caller, tab, tabs)
    return tab
  }

  private async keepCookies(project: string, browser: Running): Promise<void> {
    if (this.deps.context !== undefined) return
    try {
      // Chromium drops these when it closes, and with them the sign-ins made without "remember me".
      const cookies = JSON.stringify((await browser.context.cookies()).filter((each) => each.expires === -1))
      if (cookies === browser.cookies) return
      const file = join(this.profileOf(project), COOKIES_FILE)
      writeFileSync(file, cookies, { mode: 0o600 })
      chmodSync(file, 0o600)
      browser.cookies = cookies
    } catch {
      // The browser is gone or its profile is: the cookies of the last look stay.
    }
  }

  /** Closes the project's browser, then runs `after`; a start meanwhile waits for both. */
  private end(project: string, after?: () => void): Promise<void> {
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

  private async shut(project: string, browser: Running): Promise<void> {
    browser.closing = true
    for (const [owner, tabs] of browser.tabs) for (const name of tabs.keys()) this.say(callerOfOwner(project, owner), name, 'closed: the browser was closed')
    await within(this.keepCookies(project, browser), CLOSE_MS)
    const closed = await within(browser.context.close().then(() => true, () => true), CLOSE_MS)
    if (closed !== true && browser.pid !== undefined) {
      this.deps.log(`browser: ${project}: it did not close in ${CLOSE_MS / 1000} s, ending pid ${browser.pid}`)
      await killBrowser({ pid: browser.pid }, this.deps.log)
    }
    await browser.recorded
    this.left.drop(project)
    this.deps.log(`browser: ${project}: closed`)
  }

  /** It crashed, or someone ended its process: the next call starts another. */
  private async closedItself(project: string, browser: Running): Promise<void> {
    if ((await this.known(project)) !== browser) return
    this.running.delete(project)
    this.deps.log(`browser: ${project}: it stopped by itself`)
    await browser.recorded
    if (!this.running.has(project)) this.left.drop(project)
  }
}

function ownerOf(caller: Caller): string {
  if (!PROJECT.test(caller.project)) throw new BrowserRefused('the address of the browser names no project')
  if (caller.task !== undefined && caller.task !== '') return `task:${caller.task}`
  if (caller.chat !== undefined && caller.chat !== '') return `chat:${caller.chat}`
  throw new BrowserRefused('the browser serves the sessions of a task or a chat that Even Keel started: this address names neither')
}

/** The caller of `ownerOf`, for a line of the log. */
const callerOfOwner = (project: string, owner: string): Caller => ({ project, task: owner.slice(owner.indexOf(':') + 1) })

function gateOwner(caller: Caller, owner: string, name: string): TabOwner {
  return { project: caller.project, ...(owner.startsWith('task:') ? { task: caller.task!, chat: null } : { task: null, chat: caller.chat! }), name }
}

function tabsOf(browser: Running, owner: string): OwnerTabs {
  let tabs = browser.tabs.get(owner)
  if (tabs === undefined) browser.tabs.set(owner, (tabs = new OwnerTabs()))
  return tabs
}

/** The name of the open tab that shows the page file served at `address`. */
function tabShowing(tabs: OwnerTabs, address: string): string | undefined {
  return [...tabs].find(([, tab]) => !tab.closed && tab.page.url().replace(/[?#].*$/s, '') === address)?.[0]
}

/** A free name of a tab for a file: its own without the extension. */
function nameFor(path: string, tabs: Map<string, Tab>): string {
  return freeName(basename(path, extname(path)).replace(/[^\p{L}\p{N}._-]+/gu, '-').slice(0, 36) || 'page', tabs)
}

function freeName(name: string, tabs: Map<string, Tab>): string {
  let free = name
  for (let number = 2; tabs.has(free); number++) free = `${name}-${number}`
  return free
}

const shutKey = (project: string, owner: string, name: string): string => `${project}/${owner}/${name}`

function missing(name: string, tabs: OwnerTabs | undefined, shut: boolean): BrowserRefused {
  const others = tabs === undefined || tabs.size === 0 ? 'none is open' : `open: ${[...tabs.keys()].join(', ')}`
  if (shut) return new BrowserRefused(`the person closed tab ${name} (${others}): go on without it, or open its address again with tab_open if the work needs it`)
  return new BrowserRefused(`there is no tab ${name} (${others}): open an address in it with tab_open. A tab closes after ${IDLE_MS / 60_000} minutes without a call; sign-ins are kept`)
}

function readTheme(file: string): boolean | undefined {
  try {
    const found = readFileSync(file, 'utf8')
    return found === 'dark' || found === 'light' ? found === 'dark' : undefined
  } catch {
    return undefined
  }
}

function readCookies(file: string): Cookies {
  try {
    const found = JSON.parse(readFileSync(file, 'utf8')) as unknown
    return Array.isArray(found) ? (found as Cookies) : []
  } catch {
    return []
  }
}
