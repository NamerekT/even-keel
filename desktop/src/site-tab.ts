import { WebContentsView, type BaseWindow, type ContextMenuParams, type HandlerDetails, type NativeImage, type WebContents, type WebContentsViewConstructorOptions, type WindowOpenHandlerResponse } from 'electron'
import { readAddress } from '../../src/browser/address.js'
import { Hidden } from '../../src/browser/hidden.js'
import { COLLECT, coverGrab, UNCOVER_GRAB, type Collected } from '../../src/browser/in-page.js'
import { reachesCode } from '../../src/browser/pick-page.js'
import { Places } from '../../src/browser/pick.js'
import type { Box, NoShot, PlaceAnchor } from '../../src/browser/place.js'
import type { Grab } from '../../src/browser/tab.js'
import type { TabInput } from '../../src/browser/tab-input.js'
import { VIEWPORT } from '../../src/browser/launch.js'
import { glideMs, type OpenTab } from '../../src/browser/live.js'
import { pause, within } from '../../src/browser/wait.js'
import type { AppPickKeys, AppTabMark, AppTabNews, AppTabNotice } from '../../web/src/desktop/bridge.js'
import { AgentSide } from './agent-side.js'
import type { AgentTab } from './agent-tabs.js'
import { LIST_ASK, LIST_CLOSE } from './list-layer.js'
import { drawLayer, showLayer } from './mark-layer.js'
import { park, type Parked } from './parked.js'
import { cssCursor, markAt, siteKeys } from './tab-rules.js'
import type { Texts } from './texts.js'

/** The world our code runs in: the site's own sees neither it nor what it keeps. */
const WORLD = 77
/** How often the marks of a tab on view are looked for again: the site tells of no scroll. */
const MARKS_MS = 100
const JPEG_QUALITY = 80
const SNAP_MS = 500
const SETTLE_MS = 60
const FRAMES = 'new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))'
/** A panel narrower than this is on its way to its size, or closing. */
const MIN_SIDE = 200

export interface SiteTabDeps {
  id: string
  texts(): Texts
  tell(news: AppTabNews): void
  /** A link or a script of the site opens another tab. */
  opens(details: HandlerDetails): WindowOpenHandlerResponse
  /** Shift+Escape: the keyboard goes back to the hub's page. */
  leave(): void
  /** A key of pointing at a place (`SiteTab.keys`). */
  pick(mode: 'element' | 'area'): void
  focused(on: boolean): void
  fullScreen(on: boolean): void
  menu(params: ContextMenuParams): void
  /** `Stage.hold` of the window it is on view in; a no-op when nobody sees it. */
  hold(): Promise<() => void>
  /** The agent closes it. */
  close(): void
  gone(why: 'closed' | 'crashed'): void
  /** It came on view in a window of the app, or left it. */
  seen(on: boolean): void
  /** A line of the tab's log. */
  log(event: string): void
  /** The windows its page has opened while the tab is left to the person. */
  windows(): OpenTab[]
  /** Whether the address is closed to the tab while it is left to the person. */
  barred(url: string): Promise<boolean>
}

/** A tab of the app itself (docs/desktop/tabs.md): a site in a native view, told to the hub's page as a watched tab of a session is. */
export class SiteTab {
  /** It gets its lasting one with its name (`named`). */
  id: string
  readonly agent: AgentSide
  readonly view: WebContentsView
  readonly contents: WebContents
  /** The window it is on view in. */
  window: BaseWindow | null = null
  /** Off view since; `null` — on view. */
  hiddenSince: number | null = Date.now()
  private places: Places
  /** The person's own name for the tab while it is left to them; the session's code keeps it otherwise. */
  private label: string | null = null
  /** Why the address they wrote did not open, while the tab is left to them. */
  private failed: AppTabNotice | null = null
  /** The load on its way asks nobody whether to leave the page. */
  private freeing = false
  /** The person chose to stay on the page that asked. */
  private stayed = false
  /** The window where it is drawn unseen; `null` — it is not there. */
  private parked: Parked | null = null
  /** The file the person saves by the menu: the system asks them where. */
  private saves: string | null = null
  private readonly hidden = new Hidden()
  private anchors = new Map<string, PlaceAnchor>()
  private drawn: { marks: readonly AppTabMark[]; under: Box | null } = { marks: [], under: null }
  /** The combinations the page keeps for itself. */
  private own: Partial<AppPickKeys> = {}
  /** The site may have our layer still. */
  private laid = false
  /** The layer has failed and the log was told: every redraw would say it again. */
  private unlaid = false
  /** Where the agent's pointer was drawn last. */
  private pointer: { x: number; y: number; glide: number } | null = null
  /** The mark under the mouse. */
  private hovered: string | null = null
  /** The mark a press of the mouse went down on. */
  private pressed: string | null = null
  private said = ''
  private following: NodeJS.Timeout | undefined
  /** The site's window is taken away (`silence`). */
  private silenced = false
  private ended = false
  private emptied = false
  /** Who waits for the person to look at it (`inSight`). */
  private waiting: ((seen: boolean) => void)[] = []

  /** `bare` — a window a page opened while left to the person: it has no debugger from its birth (BTN-2714). */
  constructor(
    private readonly deps: SiteTabDeps,
    options: WebContentsViewConstructorOptions,
    bare = false,
  ) {
    this.id = deps.id
    this.view = new WebContentsView(options)
    this.contents = this.view.webContents
    this.view.setBackgroundColor('#ffffff')
    this.view.setBounds({ x: 0, y: 0, ...VIEWPORT })
    this.places = this.ownPlaces()
    this.listen()
    this.agent = new AgentSide({
      contents: this.contents,
      texts: () => deps.texts(),
      window: () => this.window,
      changed: () => {
        this.changed()
        this.redraw()
      },
      layer: (on) => (this.layered ? this.evaluate(showLayer(on)) : Promise.resolve()),
      close: () => deps.close(),
      handedOver: () => this.closeLists(),
      hold: () => deps.hold(),
    }, bare)
    this.park()
  }

  /** What the tab does now is the doing of the person at this computer. */
  get byPerson(): boolean {
    return this.agent.byPerson
  }

  /** The session's code has the tab, and names it. */
  async named(tab: AgentTab): Promise<void> {
    this.id = tab.id
    this.label = null
    this.failed = null
    // They look through the kept secrets, and give the agent's own selectors.
    this.places = this.told(tab.tab.places)
    this.takeMarks()
    tab.tab.grabs = () => this.grabs()
    await this.agent.named(tab)
  }

  /**
   * Goes to the person as a page of Electron's own (BTN-2714, `docs/browser/app.md`): the debugger leaves, and the page
   * loads again without it, for a load with it on has already told the site.
   */
  release(): void {
    this.label = this.agent.tab?.tab.person.label ?? null
    this.agent.release()
    this.places = this.ownPlaces()
    this.takeMarks()
    this.pointer = null
    this.freeing = true
    const loaded = () => {
      this.freeing = false
      this.contents.off('did-navigate', loaded)
      this.contents.off('did-fail-load', loaded)
    }
    this.contents.on('did-navigate', loaded)
    this.contents.on('did-fail-load', loaded)
    this.contents.reload()
    this.changed()
  }

  get title(): string {
    return this.contents.getTitle()
  }

  get ownLabel(): string | null {
    return this.label
  }

  /** The person saves a picture of the site for themselves. */
  save(url: string): void {
    this.saves = url
    this.contents.downloadURL(url)
  }

  /** Whether the file is the one `save` asked for. */
  isSaved(url: string): boolean {
    if (this.saves !== url) return false
    this.saves = null
    return true
  }

  get isClosed(): boolean {
    return this.ended || this.contents.isDestroyed()
  }

  get url(): string {
    return this.contents.getURL()
  }

  load(url: string): void {
    void this.contents.loadURL(url).catch(() => {})
  }

  /** Takes the site away, so that it writes no sign-in back while they are forgotten; the answer brings it back anew. */
  async empty(): Promise<() => void> {
    const { url } = this
    if (this.isClosed || url === '') return () => {}
    this.emptied = true
    await this.contents.loadURL('about:blank').catch(() => {})
    return () => {
      this.emptied = false
      if (this.isClosed) return
      // The way back leads to pages of the person who has signed out.
      this.contents.once('did-navigate', () => {
        this.contents.navigationHistory.clear()
        this.changed()
      })
      this.load(url)
    }
  }

  close(): void {
    this.end()
    if (!this.contents.isDestroyed()) this.contents.close()
  }

  /** `null` — off view: it lives on. */
  show(window: BaseWindow | null): void {
    if (this.isClosed) return
    if ((this.window === null) !== (window === null)) this.deps.seen(window !== null)
    this.window = window
    this.hiddenSince = window === null ? Date.now() : null
    this.rest(window === null)
    this.agent.onView(window !== null)
    this.follow()
    this.looked()
  }

  /** The window it is in shows nothing now, or shows it again: the agent goes on in a tab out of sight. */
  rest(on: boolean): void {
    if (this.isClosed) return
    if (on) return this.park()
    this.parked?.end()
    this.parked = null
    // Back before the person, it drops the theme of who watched it elsewhere.
    void this.agent.tab?.tab.paint(null)
  }

  /** It is drawn out of sight: its place in the window is empty meanwhile. */
  get rests(): boolean {
    return this.parked !== null
  }

  private park(): void {
    if (this.parked !== null) return
    const { width, height } = this.view.getBounds()
    this.parked = park(this.view, width < MIN_SIDE || height < MIN_SIDE ? VIEWPORT : { width, height })
  }

  /** When it stands in a window the person can see; `false` — it has closed before that. */
  inSight(): Promise<boolean> {
    return new Promise((seen) => {
      this.waiting.push(seen)
      this.looked()
    })
  }

  /** The tab or its window may have come into sight. */
  looked(): void {
    if (!this.ended && (this.window === null || !this.window.isVisible() || this.window.isMinimized())) return
    for (const seen of this.waiting.splice(0)) seen(!this.ended)
  }

  bounds(box: Box): void {
    this.view.setBounds(box)
    if (box.width >= MIN_SIDE && box.height >= MIN_SIDE) this.agent.sized(box.width, box.height)
    this.changed()
  }

  /** What the site is drawn at, in the window or out of sight. */
  get size(): { width: number; height: number } | undefined {
    if (this.isClosed) return undefined
    const { width, height } = this.view.getBounds()
    return { width, height }
  }

  /** Whoever watches it elsewhere gives it their size; `false` — the person has it before them here, at the size of its place. */
  resized(size: { width: number; height: number }): boolean {
    if (this.parked === null) return false
    this.parked.resize(size)
    this.agent.resized(size)
    this.changed()
    return true
  }

  /** The whole state to a page that has just come. */
  tellAll(tell: (news: AppTabNews) => void): void {
    tell(this.news())
    tell({ kind: 'keys', on: this.contents.isFocused() })
  }

  changed(): void {
    if (this.isClosed) return
    const news = this.news()
    const now = JSON.stringify(news)
    if (now === this.said) return
    this.said = now
    this.deps.tell(news)
  }

  input(input: TabInput): void {
    if (this.isClosed) return
    switch (input.kind) {
      case 'url':
        return this.goTo(input.url)
      case 'go':
        return this.go(input.to)
      case 'name':
        if (!this.agent.left) return this.agent.person(input)
        this.label = input.name === '' ? null : input.name
        return this.changed()
      case 'wheel':
        return this.contents.sendInputEvent({ type: 'mouseWheel', x: Math.round(input.x), y: Math.round(input.y), deltaX: -input.dx, deltaY: -input.dy, canScroll: true })
      case 'marks':
        this.anchors = new Map(input.marks.map(({ id, anchor }) => [id, anchor]))
        this.places.take(input)
        return this.follow()
      default:
        this.places.take(input)
    }
  }

  keys(own: Partial<AppPickKeys>): void {
    this.own = own
  }

  draw(marks: readonly AppTabMark[], under: Box | null): void {
    this.drawn = { marks, under }
    this.redraw()
  }

  go(to: 'back' | 'forward' | 'reload' | 'stop'): void {
    this.agent.here()
    if (!this.agent.left) return this.agent.person({ kind: 'go', to })
    this.failed = null
    const { navigationHistory } = this.contents
    if (to === 'back') {
      if (this.behind) navigationHistory.goBack()
    } else if (to === 'forward') navigationHistory.goForward()
    else if (to === 'reload') this.contents.reload()
    else this.contents.stop()
    this.changed()
  }

  private goTo(url: string): void {
    this.agent.here()
    if (this.agent.left) void this.visit(url)
    else this.agent.person({ kind: 'url', url })
    // The person goes on in the site, as in any browser.
    if (this.window !== null) this.contents.focus()
  }

  /** The address the person wrote for a tab left to them; `Person.does` does it with the debugger on. */
  private async visit(raw: string): Promise<void> {
    const read = readAddress(raw)
    if ('wrong' in read) return this.fail({ code: 'browser.badAddress', params: { address: raw.trim() } })
    this.fail(null)
    this.stayed = false
    const failure = await this.contents.loadURL(read.url).then(
      () => undefined,
      (error: unknown) => error as { code?: string },
    )
    // A page they chose to stay on, a file that comes instead of a page and one more address are no failure.
    if (failure === undefined || failure.code === 'ERR_ABORTED' || this.stayed) return
    const closed = await this.deps.barred(read.url).catch(() => false)
    this.fail({ code: closed ? 'browser.addressClosed' : 'browser.addressFailed', params: { address: read.url } })
  }

  private fail(notice: AppTabNotice | null): void {
    this.failed = notice
    this.changed()
  }

  /** There is a page to go back to; the blank one a tab is born on is none. */
  private get behind(): boolean {
    const { navigationHistory } = this.contents
    return navigationHistory.canGoBack() && !(navigationHistory.getActiveIndex() === 1 && navigationHistory.getEntryAtIndex(0)?.url === 'about:blank')
  }

  private news(): AppTabNews {
    const { contents } = this
    const url = contents.getURL()
    const { width, height } = this.view.getBounds()
    const told = this.agent.state
    // The lists of the site are native here, and the notices of a tab are those of `AppTabNotice`.
    if (told !== null) return { kind: 'page', page: { ...told, failed: told.failed as AppTabNotice | null, picker: null }, size: { width, height } }
    return {
      kind: 'page',
      page: {
        url,
        title: contents.getTitle(),
        label: this.label,
        back: this.behind,
        forward: contents.navigationHistory.canGoForward(),
        loading: contents.isLoadingMainFrame(),
        driver: null,
        waits: false,
        cursor: null,
        selection: '',
        failed: this.failed,
        picker: null,
        under: this.places.under,
        spots: this.places.spots,
        tabs: this.deps.windows(),
      },
      size: { width, height },
    }
  }

  private listen(): void {
    const { contents, deps } = this
    // On a Mac "copy" and "paste" are keys of the menu.
    contents.setIgnoreMenuShortcuts(process.platform !== 'darwin')
    contents.setWindowOpenHandler((details) => deps.opens(details))
    contents.ipc.handle(LIST_ASK, (_event, on: unknown) => {
      this.silence(on === true)
      // The agent's typing opens no list: it would cover what the agent presses next.
      return this.agent.last === 'person'
    })
    const moved = () => {
      // A page that has gone says nothing of the field it left.
      this.silence(false)
      this.changed()
      this.places.moved()
      this.redraw()
    }
    contents.on('did-navigate', moved)
    contents.on('did-navigate-in-page', moved)
    contents.on('did-finish-load', moved)
    contents.on('did-start-loading', () => this.changed())
    contents.on('did-stop-loading', () => this.changed())
    contents.on('page-title-updated', () => this.changed())
    contents.on('cursor-changed', (_event, type) => deps.tell({ kind: 'cursor', cursor: cssCursor(type) }))
    contents.on('focus', () => {
      deps.focused(true)
      deps.tell({ kind: 'keys', on: true })
    })
    contents.on('blur', () => {
      this.agent.blurred()
      deps.focused(false)
      deps.tell({ kind: 'keys', on: false })
    })
    contents.on('enter-html-full-screen', () => deps.fullScreen(true))
    contents.on('leave-html-full-screen', () => deps.fullScreen(false))
    contents.on('context-menu', (_event, params) => deps.menu(params))
    contents.on('before-mouse-event', (event, mouse) => {
      // Heard before the site: a frame taken away with its field said nothing, and the field pressed now says so anew.
      if (mouse.type === 'mouseDown') this.silence(false)
      if (!this.agent.ownMouse(mouse) && this.markTakes(mouse)) event.preventDefault()
    })
    contents.on('before-input-event', (event, key) => {
      const meaning = siteKeys(key, process.platform === 'darwin', this.own)
      if (meaning === null) return this.agent.key(key)
      event.preventDefault()
      if (meaning === 'element' || meaning === 'area') {
        if (!key.isAutoRepeat) deps.pick(meaning)
      } else if (meaning === 'leave') deps.leave()
      else if (meaning === 'tools') this.tools()
      else this.go(meaning)
    })
    contents.on('will-prevent-unload', (event) => {
      // The prevented event is the site's wish to stay.
      if (this.emptied || this.freeing || this.agent.leaves()) event.preventDefault()
      else this.stayed = true
    })
    contents.on('render-process-gone', () => this.lose('crashed'))
    contents.on('destroyed', () => this.lose('closed'))
  }

  /**
   * Electron puts a field's suggestions into the window that owns the site as if the site began at its corner, and with
   * no owner puts them nowhere: the frames draw their own then (`list-layer.ts`). Without an owner the site gets no full
   * screen and no system dialog, so it has one back as soon as the field is left. A view moved to a window gets it anew.
   */
  private silence(on: boolean): void {
    if (this.isClosed || (!on && !this.silenced)) return
    this.silenced = on
    // Not in Electron's types.
    const owned = this.contents as unknown as { _setOwnerWindow(window: BaseWindow | null): void }
    owned._setOwnerWindow(on ? null : (this.parked?.window ?? this.window))
  }

  private closeLists(): void {
    if (this.isClosed) return
    for (const frame of this.contents.mainFrame.framesInSubtree) frame.send(LIST_CLOSE)
  }

  /** The developer tools in a window of their own: docked they would take the view's room, which the hub's page rules. */
  tools(): void {
    if (this.contents.isDevToolsOpened()) this.contents.closeDevTools()
    else this.contents.openDevTools({ mode: 'detach' })
  }

  inspect(x: number, y: number): void {
    if (!this.contents.isDevToolsOpened()) this.contents.openDevTools({ mode: 'detach' })
    this.contents.inspectElement(x, y)
  }

  private lose(why: 'closed' | 'crashed'): void {
    if (this.ended) return
    this.end()
    this.deps.gone(why)
  }

  private end(): void {
    this.ended = true
    clearInterval(this.following)
    this.places.left()
    this.agent.end()
    this.parked?.end()
    this.parked = null
    this.looked()
  }

  /** The places of a tab no session's code looks at: with its own words of the page and no debugger. */
  private ownPlaces(): Places {
    return this.told(new Places({
      page: { isClosed: () => this.isClosed, evaluate: (code) => this.evaluate(code), reaches: (selector, id) => this.reaches(selector, id) },
      hidden: this.hidden,
      collect: () => this.collect(),
      shot: (clip) => this.shot(clip),
    }))
  }

  /** Other places hear of the marks the page of the hub wants followed. */
  private takeMarks(): void {
    if (this.anchors.size > 0) this.places.take({ kind: 'marks', marks: [...this.anchors].map(([id, anchor]) => ({ id, anchor })) })
  }

  private told(places: Places): Places {
    places.onChange(() => this.changed())
    places.onPicked((picked, jpeg, why) => {
      if (why !== undefined) console.log(`a place was not picked: ${why}`)
      this.deps.tell({ kind: 'place', picked, jpeg: new Uint8Array(jpeg) })
    })
    return places
  }

  /** Something of ours is drawn in the site. */
  private get layered(): boolean {
    return this.drawn.marks.length > 0 || this.drawn.under !== null || this.agent.cursor !== null
  }

  private follow(): void {
    clearInterval(this.following)
    if (this.window === null || this.anchors.size === 0) return
    this.following = setInterval(() => this.places.moved(), MARKS_MS)
    this.places.moved()
  }

  private redraw(): void {
    if (this.isClosed || (!this.layered && !this.laid)) return
    this.laid = this.layered
    const marks = this.drawn.marks.flatMap((mark) => {
      const anchor = this.anchors.get(mark.id)
      return anchor === undefined ? [] : [{ ...mark, anchor }]
    })
    const next = this.agent.cursor
    if (next !== null && (next.x !== this.pointer?.x || next.y !== this.pointer.y)) this.pointer = { x: next.x, y: next.y, glide: glideMs(this.pointer, next) }
    if (next === null) this.pointer = null
    void this.evaluate(drawLayer(marks, this.drawn.under, next === null ? null : { ...this.pointer!, n: next.n })).catch((error: unknown) => {
      if (this.unlaid) return
      this.unlaid = true
      this.deps.log(`the marks and the pointer are not drawn in the site: ${String(error).split('\n', 1)[0]}`)
    })
    // Drawn just now it is in sight.
    if (this.agent.filmed && this.layered) void this.evaluate(showLayer(false)).catch(() => {})
  }

  /** Whether the event is of a mark and not of the site under it. */
  private markTakes({ type, x, y, button }: Electron.MouseInputEvent): boolean {
    if (type !== 'mouseDown' && type !== 'mouseUp' && type !== 'mouseMove' && type !== 'mouseLeave') return false
    const at = type === 'mouseLeave' || this.places.spots.length === 0 ? null : markAt(this.places.spots.filter(({ id }) => this.drawn.marks.some((mark) => mark.id === id)), this.view.getBounds(), { x, y })
    if (at !== this.hovered) {
      this.hovered = at
      this.deps.tell({ kind: 'mark', id: at, pressed: false })
    }
    if (type === 'mouseDown' && button === 'left' && at !== null) {
      this.pressed = at
      return true
    }
    if (type !== 'mouseUp' || this.pressed === null || button !== 'left') return false
    if (this.pressed === at) this.deps.tell({ kind: 'mark', id: at, pressed: true })
    this.pressed = null
    return true
  }

  private evaluate(code: string): Promise<unknown> {
    return this.contents.executeJavaScriptInIsolatedWorld(WORLD, [{ code }])
  }

  private async collect(): Promise<void> {
    const found = (await this.evaluate(COLLECT).catch(() => undefined)) as Collected | undefined
    for (const value of found?.values ?? []) this.hidden.add(value)
  }

  /** A place picked before the session has named the tab: with the passwords as dots, as a session's own picture is. */
  private async shot(clip: Box): Promise<Buffer | NoShot> {
    try {
      await this.evaluate(coverGrab(false))
      return await this.grab(clip)
    } catch {
      return 'failed'
    } finally {
      void this.evaluate(UNCOVER_GRAB).catch(() => {})
    }
  }

  /** The view as it stands, our marks and the agent's pointer too: what `Still` shows the person. */
  async snap(): Promise<NativeImage | undefined> {
    const picture = await within(this.contents.capturePage().catch(() => undefined), SNAP_MS)
    return picture === undefined || picture.isEmpty() ? undefined : picture
  }

  /** Resolves once the site is drawn as it is after a picture of the library's: its scroll comes back a frame or two late. */
  async redrawn(): Promise<void> {
    await within(this.evaluate(FRAMES).catch(() => {}), SNAP_MS)
    await pause(SETTLE_MS)
  }

  /** How to picture the view as it stands; `undefined` — nobody sees it here, and nobody is disturbed by another way. */
  private grabs(): Grab | undefined {
    return this.window === null || this.rests ? undefined : (clip) => this.grab(clip)
  }

  /** The view as it stands, without our marks. */
  private async grab({ x, y, width, height }: Box): Promise<Buffer> {
    try {
      await this.evaluate(showLayer(false))
      const [left, top] = [Math.floor(x), Math.floor(y)]
      const rect = { x: left, y: top, width: Math.ceil(x + width) - left, height: Math.ceil(y + height) - top }
      // The first picture of a page with no debugger fails now and then, before the view has a frame for it.
      const picture = await this.contents.capturePage(rect).catch(async () => {
        await pause(SETTLE_MS)
        return this.contents.capturePage(rect)
      })
      if (picture.isEmpty()) throw new Error('the view gave an empty picture')
      return picture.toJPEG(JPEG_QUALITY)
    } finally {
      if (!this.agent.filmed) void this.evaluate(showLayer(true)).catch(() => {})
    }
  }

  private async reaches(selector: string, id: string): Promise<boolean> {
    return (await this.evaluate(reachesCode(selector, id))) === true
  }
}
