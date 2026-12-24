import { dialog, WebContentsView, type BaseWindow, type ContextMenuParams, type HandlerDetails, type WebContents, type WebContentsViewConstructorOptions, type WindowOpenHandlerResponse } from 'electron'
import { readAddress } from '../../src/browser/address.js'
import { Hidden } from '../../src/browser/hidden.js'
import { COLLECT, coverLive, UNCOVER_LIVE, type Collected } from '../../src/browser/in-page.js'
import type { OpenTab } from '../../src/browser/page-shape.js'
import { INTO_FRAME, IS_PICKED } from '../../src/browser/pick-page.js'
import { Places } from '../../src/browser/pick.js'
import type { Box, NoShot, PlaceAnchor } from '../../src/browser/place.js'
import type { TabInput } from '../../src/browser/tab-input.js'
import type { AppTabMark, AppTabNews, AppTabNotice } from '../../web/src/desktop/bridge.js'
import { drawLayer, showLayer } from './mark-layer.js'
import { cssCursor, markAt, siteKeys } from './tab-rules.js'
import type { Texts } from './texts.js'

/** The world our code runs in: the site's own sees neither it nor what it keeps. */
const WORLD = 77
/** How often the marks of a tab on view are looked for again: the site tells of no scroll. */
const MARKS_MS = 100
const JPEG_QUALITY = 80
const ABORTED = -3
/** Closed by us (`SiteTabs`): the only thing here that blocks a request. */
const BLOCKED = -20
export const TAB_SIZE = { width: 1_000, height: 700 }

export interface SiteTabDeps {
  id: string
  texts(): Texts
  tell(news: AppTabNews): void
  /** A link or a script of the site opens another tab. */
  opens(details: HandlerDetails): WindowOpenHandlerResponse
  /** Shift+Escape: the keyboard goes back to the hub's page. */
  leave(): void
  focused(on: boolean): void
  fullScreen(on: boolean): void
  menu(params: ContextMenuParams): void
  gone(why: 'closed' | 'crashed'): void
}

/** A tab of the app itself (docs/desktop/tabs.md): a site in a native view, told to the hub's page as a watched tab of a session is. */
export class SiteTab {
  readonly view: WebContentsView
  readonly contents: WebContents
  /** The window it is on view in. */
  window: BaseWindow | null = null
  /** Off view since; `null` — on view. */
  hiddenSince: number | null = Date.now()
  /** The tabs its site opened, those still open. */
  opened: { tab: SiteTab; behind: boolean }[] = []
  private label: string | null = null
  private failed: AppTabNotice | null = null
  private readonly places: Places
  private readonly hidden = new Hidden()
  private anchors = new Map<string, PlaceAnchor>()
  private drawn: { marks: readonly AppTabMark[]; under: Box | null } = { marks: [], under: null }
  /** The mark under the mouse. */
  private hovered: string | null = null
  /** The mark a press of the mouse went down on. */
  private pressed: string | null = null
  private told = ''
  private following: NodeJS.Timeout | undefined
  private ended = false
  private emptied = false
  /** Who waits for the person to look at it (`inSight`). */
  private waiting: ((seen: boolean) => void)[] = []

  constructor(
    private readonly deps: SiteTabDeps,
    options: WebContentsViewConstructorOptions,
  ) {
    this.view = new WebContentsView(options)
    this.contents = this.view.webContents
    this.view.setBackgroundColor('#ffffff')
    this.view.setBounds({ x: 0, y: 0, ...TAB_SIZE })
    this.view.setVisible(false)
    this.places = new Places({
      page: { isClosed: () => this.isClosed, evaluate: (code) => this.evaluate(code), reaches: (selector, id) => this.reaches(selector, id) },
      hidden: this.hidden,
      collect: () => this.collect(),
      shot: (clip) => this.shot(clip),
    })
    this.places.onChange(() => this.changed())
    this.places.onPicked((picked, jpeg) => this.deps.tell({ kind: 'place', picked, jpeg: new Uint8Array(jpeg) }))
    this.listen()
  }

  get id(): string {
    return this.deps.id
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

  fail(why: AppTabNotice): void {
    this.failed = why
    this.changed()
  }

  /** `null` — off view: it lives on. */
  show(window: BaseWindow | null): void {
    if (this.isClosed) return
    this.window = window
    this.hiddenSince = window === null ? Date.now() : null
    this.view.setVisible(window !== null)
    this.follow()
    this.looked()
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
    this.changed()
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
    if (now === this.told) return
    this.told = now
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
        this.label = input.name.trim() || null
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

  draw(marks: readonly AppTabMark[], under: Box | null): void {
    this.drawn = { marks, under }
    this.redraw()
  }

  go(to: 'back' | 'forward' | 'reload' | 'stop'): void {
    const { navigationHistory } = this.contents
    if (to === 'back') navigationHistory.goBack()
    else if (to === 'forward') navigationHistory.goForward()
    else if (to === 'stop') this.contents.stop()
    else this.contents.reload()
  }

  private goTo(typed: string): void {
    const read = readAddress(typed)
    if ('url' in read) {
      this.load(read.url)
      // The person goes on in the site, as in any browser.
      if (this.window !== null) this.contents.focus()
      return
    }
    if (read.wrong !== 'empty') this.fail({ code: 'browser.badAddress', params: { address: typed.trim() } })
  }

  private news(): AppTabNews {
    const { contents } = this
    const url = contents.getURL()
    const itself: OpenTab = { id: this.id, name: this.id, opener: null, label: this.label, url }
    const { width, height } = this.view.getBounds()
    return {
      kind: 'page',
      page: {
        url,
        title: contents.getTitle(),
        label: this.label,
        back: contents.navigationHistory.canGoBack(),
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
        // One opened behind the site leaves the view alone, as those of an agent's step do.
        tabs: [itself, ...this.opened.map(({ tab, behind }): OpenTab => ({ id: tab.id, name: tab.id, opener: behind ? 'agent' : 'person', label: tab.label, url: tab.url }))],
      },
      size: { width, height },
    }
  }

  private listen(): void {
    const { contents, deps } = this
    // On a Mac "copy" and "paste" are keys of the menu.
    contents.setIgnoreMenuShortcuts(process.platform !== 'darwin')
    contents.setWindowOpenHandler((details) => deps.opens(details))
    contents.on('did-start-navigation', ({ isMainFrame, isSameDocument }) => {
      if (!isMainFrame || isSameDocument) return
      this.failed = null
      this.changed()
    })
    contents.on('did-fail-load', (_event, code, _description, url, isMainFrame) => {
      if (!isMainFrame || code === ABORTED) return
      this.fail({ code: code === BLOCKED ? 'browser.addressClosed' : 'browser.addressFailed', params: { address: url } })
    })
    const moved = () => {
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
      deps.focused(false)
      deps.tell({ kind: 'keys', on: false })
    })
    contents.on('enter-html-full-screen', () => deps.fullScreen(true))
    contents.on('leave-html-full-screen', () => deps.fullScreen(false))
    contents.on('context-menu', (_event, params) => deps.menu(params))
    contents.on('before-mouse-event', (event, mouse) => {
      if (this.markTakes(mouse)) event.preventDefault()
    })
    contents.on('before-input-event', (event, key) => {
      const meaning = siteKeys(key, process.platform === 'darwin')
      if (meaning === null) return
      event.preventDefault()
      if (meaning === 'leave') deps.leave()
      else if (meaning === 'tools') this.tools()
      else this.go(meaning)
    })
    contents.on('will-prevent-unload', (event) => {
      if (this.emptied) return event.preventDefault()
      const texts = deps.texts()
      const ask = { type: 'question' as const, title: 'Even Keel', message: texts.leaveSite, detail: texts.leaveSiteHint, buttons: [texts.leaveSiteYes, texts.leaveSiteNo], defaultId: 0, cancelId: 1, noLink: true }
      // The prevented event is the site's wish to stay.
      if ((this.window === null ? dialog.showMessageBoxSync(ask) : dialog.showMessageBoxSync(this.window, ask)) === 0) event.preventDefault()
    })
    contents.on('render-process-gone', () => this.lose('crashed'))
    contents.on('destroyed', () => this.lose('closed'))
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
    this.looked()
  }

  private follow(): void {
    clearInterval(this.following)
    if (this.window === null || this.anchors.size === 0) return
    this.following = setInterval(() => this.places.moved(), MARKS_MS)
    this.places.moved()
  }

  private redraw(): void {
    if (this.isClosed) return
    const marks = this.drawn.marks.flatMap((mark) => {
      const anchor = this.anchors.get(mark.id)
      return anchor === undefined ? [] : [{ ...mark, anchor }]
    })
    void this.evaluate(drawLayer(marks, this.drawn.under)).catch(() => {})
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

  /** Without our marks and with the passwords as dots, as a session's own picture is. */
  private async shot({ x, y, width, height }: Box): Promise<Buffer | NoShot> {
    try {
      await this.evaluate(coverLive(false))
      await this.evaluate(showLayer(false))
      const [left, top] = [Math.floor(x), Math.floor(y)]
      const picture = await this.contents.capturePage({ x: left, y: top, width: Math.ceil(x + width) - left, height: Math.ceil(y + height) - top })
      return picture.isEmpty() ? 'failed' : picture.toJPEG(JPEG_QUALITY)
    } catch {
      return 'failed'
    } finally {
      void this.evaluate(UNCOVER_LIVE).catch(() => {})
      void this.evaluate(showLayer(true)).catch(() => {})
    }
  }

  /** The selector as `tab_act` reads it: a tree a part, open shadow trees looked through, one element and no other. */
  private async reaches(selector: string, id: string): Promise<boolean> {
    return (await this.evaluate(reachesCode(selector, id))) === true
  }
}

const reachesCode = (selector: string, id: string) => `(() => {
  const all = (root, selector) => {
    const found = [...root.querySelectorAll(selector)]
    for (const element of root.querySelectorAll('*')) if (element.shadowRoot) found.push(...all(element.shadowRoot, selector))
    return found
  }
  let roots = [document]
  const frames = ${JSON.stringify(selector.split(INTO_FRAME).map((frame) => frame.split(' >> ')))}
  let found = []
  for (const [index, trees] of frames.entries()) {
    for (const tree of trees) {
      found = [...new Set(roots.flatMap((root) => all(root, tree)))]
      roots = found.map((each) => each.shadowRoot || each)
    }
    if (index < frames.length - 1) roots = found.flatMap((each) => each.contentDocument || [])
  }
  return found.length === 1 && (${IS_PICKED})(found[0], ${JSON.stringify(id)})
})()`
