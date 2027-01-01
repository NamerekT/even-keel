import { join } from 'node:path'
import { BrowserWindow, dialog, nativeTheme, screen, shell, WebContentsView, type WebContents } from 'electron'
import type { HubPageArgs, SetupWay, ShellAsk, ShellState } from './channels.js'
import { showContextMenu } from './context-menu.js'
import { dockerScreenOf, type DockerAct } from './docker-screen.js'
import type { DockerSetup } from './docker.js'
import { checkHub, findHub, isAway, type Get, type HubFound } from './hub.js'
import { defaultStrip, opensIn, siteOf, staysInWindow, stripOf, type Strip } from './rules.js'
import { searchScreenOf, waysScreenOf, type SearchDone } from './search-screen.js'
import { samePlace, type HubSearch } from './search.js'
import { boundsOn, deviceOf, placeToKeep, type Settings, type SettingsFile } from './settings.js'
import type { Language } from './settings.js'
import { setupScreenOf, type SetupAct } from './setup-screen.js'
import type { LocalSetup } from './setup.js'
import { Stage } from './stage.js'
import { stillView } from './still-view.js'
import { textsOf } from './texts.js'

/** The strip's height, set by the design (BTN-2363). */
const STRIP = 36
/** How often the app asks a hub that does not answer. */
const RETRY_MS = 5_000
const ABORTED = -3

export const HERE = import.meta.dirname
export const ASSETS = join(HERE, '..', '..', '..', 'assets')

export interface AppContext {
  settings: SettingsFile
  /** `AgentEnd.id`. */
  id(): string
  /** The hub's own page has loaded in a window. */
  pageCame(): void
  version: string
  /** The window's icon where the system takes none from the program itself. */
  icon: string | undefined
  get: Get
  /** "Save the picture…" of the hub's page, which asks for the place as a download by a link does not. */
  savePicture(contents: WebContents, url: string): void
  language(): Language
  /** The version the strip offers a restart for. */
  update(): string | null
  installUpdate(): void
  updateLater(): void
  menu(window: AppWindow, at: { x: number; y: number }): void
  /** The hub changed: the other windows show the old one. */
  hubChanged(by: AppWindow): void
  /** Even Keel set up on this computer; `null` — the app cannot do it on this system. */
  setup: LocalSetup | null
  /** A hub in Docker on this computer; `null` where `setup` is. */
  docker: DockerSetup | null
  /** The hubs this computer knows of, looked for anew each time a screen with them opens. */
  search: HubSearch
}

/** A window of the app: its own page with the strip, and the hub's page in a view of its own right under it. */
export class AppWindow {
  static readonly all = new Set<AppWindow>()
  readonly window: BrowserWindow
  /** The hub's page and the app's tab over it. */
  readonly stage: Stage
  private view: WebContentsView | null = null
  private screen: ShellState['screen'] = 'connecting'
  private way: SetupWay = 'setup'
  private strip: Strip
  private address = ''
  private failure: HubFound | null = null
  /** The address being opened from the list or from the field: its screen stays until the page is there. */
  private pressed: string | null = null
  /** The line of the list that did not open. */
  private failed: SearchDone['failed'] = null
  private title = 'Even Keel'
  /** The page to open once the hub answers. */
  private wanted: string | null = null
  private retry: NodeJS.Timeout | undefined
  private fullScreen = false
  /** Counts the ways taken: an answer to an older one is late. */
  private step = 0

  constructor(
    private readonly app: AppContext,
    /** The one that remembers its place and stays in the tray. */
    readonly main: boolean,
  ) {
    const { current } = app.settings
    this.strip = stripOf(current.color) ?? defaultStrip(nativeTheme.shouldUseDarkColors)
    const bounds = boundsOn(main ? current.bounds : null, screen.getAllDisplays().map((display) => display.workArea))
    this.window = new BrowserWindow({
      ...bounds,
      minWidth: 420,
      minHeight: 320,
      show: false,
      title: this.title,
      icon: app.icon,
      backgroundColor: this.strip.color,
      autoHideMenuBar: true,
      titleBarStyle: 'hidden',
      titleBarOverlay: this.overlay(),
      webPreferences: { preload: join(HERE, 'shell.cjs') },
    })
    this.stage = new Stage(this.window, () => (this.fullScreen ? 0 : STRIP), (on) => this.setFullScreen(on), stillView)
    this.stage.paint(this.strip.color)
    AppWindow.all.add(this)
    this.window.webContents.on('will-navigate', (event) => event.preventDefault())
    this.window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    this.window.webContents.once('did-finish-load', () => {
      if (main && current.maximized) this.window.maximize()
      this.window.show()
    })
    this.window.on('resize', () => this.stage.lay())
    // The tab outlives the window it stood in.
    if (!main) this.window.on('close', () => this.stage.clear())
    // The mouse's own back and forward buttons on Windows.
    this.window.on('app-command', (_event, command) => {
      if (command === 'browser-backward') this.back()
      if (command === 'browser-forward') this.forward()
    })
    this.window.on('closed', () => {
      clearTimeout(this.retry)
      AppWindow.all.delete(this)
      this.view?.webContents.close()
    })
    if (main) this.rememberPlace(bounds)
    void this.window.loadFile(join(ASSETS, 'shell.html'))
  }

  /** The hub's page of this window while it is shown. */
  get page(): WebContents | null {
    return this.view !== null && this.screen === 'hub' ? this.view.webContents : null
  }

  static of(contents: WebContents): AppWindow | null {
    return [...AppWindow.all].find((each) => each.window.webContents === contents || each.view?.webContents === contents) ?? null
  }

  back(): void {
    if (this.stage.keyed !== null) this.stage.keyed.go('back')
    else this.page?.navigationHistory.goBack()
  }

  forward(): void {
    if (this.stage.keyed !== null) this.stage.keyed.go('forward')
    else this.page?.navigationHistory.goForward()
  }

  reload(): void {
    if (this.screen === 'away') void this.tryAgain()
    else if (this.stage.keyed !== null) this.stage.keyed.go('reload')
    else this.page?.reload()
  }

  /** The person asked for a page: in front, the hub's address with this path, or the first screen without a hub. */
  open(path = '/'): void {
    const { hub } = this.app.settings.current
    if (hub !== null) this.load(new URL(path, hub).href)
    else this.chooseHub()
  }

  bringForward(): void {
    if (this.window.isMinimized()) this.window.restore()
    this.window.show()
    this.window.focus()
  }

  /** The hubs of this computer, looked for anew. */
  chooseHub(): void {
    this.failed = null
    this.show('search')
    void this.app.search.look()
  }

  private askAddress(address = this.app.settings.current.hub ?? ''): void {
    this.failure = null
    this.address = address
    this.show('address')
  }

  /** The setup moved on. */
  setupChanged(): void {
    if (this.screen === 'setup') this.draw()
  }

  /** Even Keel set up here answers: its page, unless the person has gone to another screen meanwhile. */
  setupReady(url: string): void {
    if (this.screen === 'setup' && this.way === 'setup') void this.connect(url, false)
  }

  /** The search has found something, or is over. */
  searchChanged(): void {
    if (this.screen === 'search' || this.screen === 'ways') this.draw()
  }

  private show(screen: 'search' | 'ways' | 'setup' | 'address'): void {
    // A page still on its way would come over the screen the person has gone to.
    if (this.wanted !== null) this.view?.webContents.stop()
    this.leave(screen)
    this.draw()
    this.window.webContents.focus()
  }

  private setUp(act: SetupAct): void {
    const { setup } = this.app
    if (setup === null) return
    if (act === 'site') return void shell.openExternal('https://nodejs.org/en/download')
    if (act === 'hub') return this.askAddress(setup.view.at === 'machine' ? (setup.view.page ?? setup.view.hub) : undefined)
    if (act === 'back') return this.leaveSetup()
    if (act === 'begin') void setup.begin()
    if (act === 'node') void setup.installNode()
    if (act === 'retry') void setup.retry()
    if (act === 'open') void setup.openHub()
    this.showSetup('setup')
  }

  private setUpDocker(act: DockerAct): void {
    const { docker } = this.app
    if (docker === null) return
    if (act === 'site') return void shell.openExternal('https://www.docker.com/products/docker-desktop/')
    if (act === 'back') return this.leaveSetup()
    if (act === 'file') return docker.view.at === 'done' && docker.view.env !== null ? shell.showItemInFolder(docker.view.env) : undefined
    if (act === 'open') return void this.openDocker(docker)
    if (act === 'folder') return void this.chooseFolder(docker)
    if (act === 'begin') void docker.begin()
    if (act === 'alone') docker.choose(0)
    if (act === 'machines') docker.choose(1)
    if (act === 'fewer') docker.more(-1)
    if (act === 'more') docker.more(1)
    if (act === 'install') void docker.install()
    if (act === 'existing') void docker.startExisting()
    if (act === 'retry') void docker.retry()
    this.showSetup('docker')
  }

  private async openDocker(docker: DockerSetup): Promise<void> {
    const url = await docker.open()
    if (url !== null && this.screen === 'setup') await this.connect(url, false)
  }

  private async chooseFolder(docker: DockerSetup): Promise<void> {
    const { filePaths } = await dialog.showOpenDialog(this.window, { title: textsOf(this.app.language()).docker.folder, properties: ['openDirectory', 'createDirectory', 'promptToCreate'] })
    if (filePaths[0] !== undefined) void docker.putInto(filePaths[0])
  }

  private showSetup(way: SetupWay): void {
    if (this.screen === 'setup' && this.way === way) return
    this.way = way
    this.show('setup')
  }

  private leaveSetup(): void {
    this.show('ways')
    // A set-up that stopped on the way may have left a hub here.
    void this.app.search.look(true)
  }

  handle(ask: ShellAsk): void {
    if (ask.do === 'ready') return this.draw()
    if (ask.do === 'menu') return this.app.menu(this, { x: ask.x, y: ask.y })
    if (ask.do === 'update') return this.app.installUpdate()
    if (ask.do === 'later') return this.app.updateLater()
    if (ask.do === 'retry') return void this.tryAgain()
    if (ask.do === 'choose') return this.chooseHub()
    if (ask.do === 'again') return this.searchAgain()
    if (ask.do === 'startDocker') return void this.app.search.startDocker()
    if (ask.do === 'ways') return this.show('ways')
    if (ask.do === 'address') return this.askAddress()
    if (ask.do === 'back') return this.show('search')
    if (ask.do === 'cancel') return this.cancelChoice()
    if (ask.do === 'open') return void this.openFound(String(ask.address))
    if (ask.do === 'setup') return this.setUp(ask.act)
    if (ask.do === 'docker') return this.setUpDocker(ask.act)
    if (ask.do === 'connect') void this.connect(String(ask.address), ask.anyway === true)
  }

  /** The strip and the screens anew: the language, the colour, the update. */
  draw(): void {
    if (this.window.isDestroyed()) return
    const texts = textsOf(this.app.language())
    const { failure } = this
    const version = this.app.update()
    const { setup, docker, search } = this.app
    const { hub } = this.app.settings.current
    const state: ShellState = {
      screen: this.screen,
      strip: this.strip,
      title: this.title,
      language: this.app.language(),
      address: this.address,
      failure: failure === null || failure.kind === 'ok' ? null : texts.failure[failure.kind]('origin' in failure ? new URL(failure.origin).host : '', 'to' in failure ? failure.to : ''),
      anyway: failure?.kind === 'elsewhere',
      trying: this.screen === 'address' && this.pressed !== null,
      // Texts ready to draw, for no message carries a function.
      search: this.screen !== 'search' ? null : searchScreenOf(search.view, { hub, pressed: this.pressed, failed: this.failed, setup: setup !== null }, texts),
      ways: this.screen !== 'ways' ? null : waysScreenOf(search.view, texts),
      setup: this.screen !== 'setup' ? null : this.way === 'docker' ? docker && dockerScreenOf(docker.view, texts) : setup && setupScreenOf(setup.view, texts),
      way: this.way,
      update: version === null ? null : texts.updateReady(version),
      texts: {
        menu: texts.menu, addressTitle: texts.addressTitle, addressHint: texts.addressHint, back: texts.back, connect: texts.connect, connecting: texts.connecting,
        openAnyway: texts.openAnyway, awayTitle: texts.awayTitle, awayHint: texts.awayHint, retry: texts.retry, otherAddress: texts.otherAddress,
        updateLater: texts.updateLater,
      },
    }
    this.window.webContents.send('shell:state', state)
    this.window.setTitle(this.title)
  }

  /** The system's theme changed: the page tells its own colour itself, the app's screens follow here. */
  themeChanged(): void {
    if (this.screen !== 'hub') this.paint(defaultStrip(nativeTheme.shouldUseDarkColors))
  }

  private searchAgain(): void {
    this.failed = null
    void this.app.search.look(true)
  }

  /** The address the person typed, or the one of an Even Keel just set up. */
  private async connect(typed: string, anyway: boolean): Promise<void> {
    if (this.screen !== 'address') this.leave('connecting')
    const step = ++this.step
    this.address = typed
    this.failure = null
    if (this.screen === 'address') this.pressed = typed
    this.draw()
    const found = await findHub(typed, this.app.get)
    if (step !== this.step || this.goTo(found, anyway)) return
    this.refuse(found)
  }

  /** A line of the hubs found: a stopped one is started first, and one that is starting is waited for. */
  private async openFound(address: string): Promise<void> {
    if (this.pressed !== null) return
    const { hub } = this.app.settings.current
    const seen = this.app.search.view.hubs.find((each) => samePlace(each.address, address))
    if (hub !== null && samePlace(address, hub) && seen?.state === 'answers' && this.view !== null && this.wanted === null) return this.enter()
    const step = ++this.step
    this.pressed = address
    this.failed = null
    this.draw()
    const why = seen?.state === 'stopped' || seen?.state === 'starting' ? await this.app.search.start(seen) : null
    if (step !== this.step) return
    const found = why === null ? await findHub(address, this.app.get) : null
    if (step !== this.step || (found !== null && this.goTo(found, false))) return
    if (found !== null && found.kind !== 'unreachable') {
      // There is more to say of it than fits in a line, and "Open anyway" to press.
      this.address = address
      return this.refuse(found)
    }
    this.pressed = null
    this.failed = { address, why }
    this.draw()
  }

  /** `false` — it is no hub to go to. */
  private goTo(found: HubFound, anyway: boolean): boolean {
    if (found.kind !== 'ok' && !(found.kind === 'elsewhere' && anyway)) return false
    const { origin } = found
    if (origin !== this.app.settings.current.hub) {
      this.dropView()
      this.app.settings.save({ hub: origin })
      this.app.hubChanged(this)
    }
    this.load(found.url)
    return true
  }

  private refuse(found: HubFound): void {
    this.failure = found
    this.pressed = null
    this.screen = 'address'
    this.draw()
  }

  private cancelChoice(): void {
    if (this.view !== null && this.wanted === null) this.enter()
    else this.open()
  }

  private load(url: string): void {
    this.step++
    clearTimeout(this.retry)
    this.wanted = url
    this.address = siteOf(url) ?? url
    if (this.screen !== 'hub' && this.pressed === null) this.leave('connecting')
    this.draw()
    this.view ??= this.makeView()
    void this.view.webContents.loadURL(url).catch(() => {})
  }

  /** The hub does not answer: its screen, and a quiet question every few seconds. */
  private away(url: string): void {
    const { hub } = this.app.settings.current
    if (hub === null) return
    this.wanted = siteOf(url) === hub ? url : `${hub}/`
    this.address = hub
    this.leave('away')
    this.draw()
    this.askLater()
  }

  private askLater(): void {
    clearTimeout(this.retry)
    const step = this.step
    this.retry = setTimeout(async () => {
      const { hub } = this.app.settings.current
      if (hub === null || step !== this.step) return
      const check = await checkHub(hub, this.app.get)
      if (step !== this.step) return
      if (check.kind === 'unreachable') this.askLater()
      else this.load(this.wanted ?? hub)
    }, RETRY_MS)
  }

  private async tryAgain(): Promise<void> {
    this.load(this.wanted ?? this.app.settings.current.hub ?? '')
  }

  private leave(to: ShellState['screen']): void {
    this.step++
    clearTimeout(this.retry)
    this.pressed = null
    this.screen = to
    this.stage.setHub(null)
  }

  /** The hub's page is there: over the app's own screens. */
  private enter(): void {
    if (this.view === null) return
    this.wanted = null
    this.pressed = null
    this.screen = 'hub'
    this.stage.setHub(this.view)
    this.draw()
    if (this.window.isFocused()) this.stage.focus()
  }

  private dropView(): void {
    if (this.view === null) return
    this.stage.setHub(null)
    this.view.webContents.close()
    this.view = null
  }

  private makeView(): WebContentsView {
    const { hub, device } = this.app.settings.current
    const args: HubPageArgs = { hub: hub!, app: this.app.id(), version: this.app.version, can: ['notify', 'tabs', 'agentTabs', 'theme', 'downloads', 'tabKeys', 'sites', 'passkeys', 'fileDrag'], device: deviceOf(device) }
    const view = new WebContentsView({
      webPreferences: { preload: join(HERE, 'page.cjs'), additionalArguments: [`--even-keel-page=${Buffer.from(JSON.stringify(args)).toString('base64')}`] },
    })
    view.setBackgroundColor(this.strip.color)
    this.stage.listen(view)
    const contents = view.webContents
    // A page of the dropped view still closing says nothing here.
    const mine = () => this.view === view && !this.window.isDestroyed()
    contents.on('did-navigate', (_event, url, status) => {
      if (!mine() || url === 'about:blank') return
      this.stage.clear()
      if (siteOf(url) === hub && isAway(status)) this.away(url)
      else {
        this.enter()
        if (siteOf(url) === hub) this.app.pageCame()
      }
    })
    contents.on('did-fail-load', (_event, code, _description, url, isMainFrame) => {
      if (mine() && isMainFrame && code !== ABORTED) this.away(url)
    })
    contents.on('render-process-gone', () => setTimeout(() => mine() && contents.reload(), 1_000))
    contents.on('page-title-updated', (_event, title) => {
      if (!mine()) return
      this.title = title
      this.draw()
    })
    contents.on('did-change-theme-color', (_event, color) => {
      const strip = stripOf(color)
      if (!mine() || strip === null) return
      if (siteOf(contents.getURL()) === hub) this.app.settings.save({ color: strip.color })
      this.paint(strip)
    })
    contents.on('enter-html-full-screen', () => this.setFullScreen(true))
    contents.on('leave-html-full-screen', () => this.setFullScreen(false))
    contents.on('context-menu', (_event, params) => showContextMenu(contents, params, this, textsOf(this.app.language()), (url) => this.app.savePicture(contents, url)))
    guardLinks(contents, hub!, (url) => {
      const second = new AppWindow(this.app, false)
      second.load(url)
    })
    return view
  }

  private paint(strip: Strip): void {
    this.strip = strip
    this.window.setBackgroundColor(strip.color)
    this.stage.paint(strip.color)
    if (process.platform !== 'darwin') this.window.setTitleBarOverlay(this.overlay())
    this.draw()
  }

  private overlay() {
    return { color: this.strip.color, symbolColor: this.strip.symbol, height: STRIP }
  }

  private setFullScreen(on: boolean): void {
    this.fullScreen = on
    this.window.setFullScreen(on)
    this.stage.lay()
  }

  private rememberPlace(asked: { width: number; height: number }): void {
    const got = this.window.getBounds()
    let timer: NodeJS.Timeout | undefined
    const save = () => {
      clearTimeout(timer)
      if (this.window.isDestroyed() || this.window.isMinimized() || this.fullScreen) return
      const place: Partial<Settings> = { bounds: placeToKeep(this.window.getNormalBounds(), asked, got), maximized: this.window.isMaximized() }
      this.app.settings.save(place)
    }
    const later = () => {
      clearTimeout(timer)
      timer = setTimeout(save, 500)
    }
    for (const event of ['resize', 'move', 'maximize', 'unmaximize'] as const) this.window.on(event as 'resize', later)
    this.window.on('close', save)
  }
}

/** Where the links of the hub's page lead: its own into a window of the app, foreign ones into the person's browser. */
function guardLinks(contents: WebContents, hub: string, openWindow: (url: string) => void): void {
  contents.setWindowOpenHandler(({ url }) => {
    const where = opensIn(url, contents.getURL(), hub)
    if (where === 'window') openWindow(url)
    if (where === 'browser') void shell.openExternal(url)
    if (where !== 'popup') return { action: 'deny' }
    // A tracker's sign-in: a plain window of the same session, without the bridge.
    return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, webPreferences: { preload: undefined, additionalArguments: [] } } }
  })
  contents.on('will-navigate', (event) => {
    if (!event.isMainFrame || staysInWindow(event.url, contents.getURL(), hub)) return
    event.preventDefault()
    if (opensIn(event.url, contents.getURL(), hub) === 'browser') void shell.openExternal(event.url)
  })
}
