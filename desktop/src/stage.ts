import type { BaseWindow, WebContentsView } from 'electron'
import type { Box } from '../../src/browser/place.js'
import type { AppTabCover } from '../../web/src/desktop/bridge.js'
import type { SiteTab } from './site-tab.js'
import { Still, stillView, type StillView } from './still.js'
import { MouseRoute, scaled } from './tab-rules.js'

const CLEAR = '#00000000'
const TYPES = { mouseDown: 'down', mouseUp: 'up', mouseMove: 'move' } as const

/**
 * The hub's page of a window and the tab on view there (docs/desktop/tabs.md). The tab lies on top and has the mouse
 * itself; while something of the page stands over it the page is on top, and the tab is seen through a hole in it.
 */
export class Stage {
  private hub: WebContentsView | null = null
  private tab: SiteTab | null = null
  /** Of the tab, in the CSS pixels of the hub's page. */
  private box: Box | null = null
  private covered: AppTabCover = null
  private readonly mouse = new MouseRoute()
  private overTab = false
  private order = ''
  private full = false
  private color = '#141413'
  /** Who had the keyboard last: it comes back there with the window. */
  private tabHasKeys = false
  private readonly still: Still

  constructor(
    private readonly window: BaseWindow,
    /** The strip's height now. */
    private readonly top: () => number,
    private readonly setFullScreen: (on: boolean) => void,
    makeStill: () => StillView = stillView,
  ) {
    this.still = new Still(window, makeStill)
    window.on('focus', () => {
      this.focus()
      this.tab?.looked()
    })
    // A window that shows nothing draws nothing, and the agent's step in the tab would wait for it.
    for (const event of ['minimize', 'hide'] as const) window.on(event as 'hide', () => this.rest(true))
    for (const event of ['restore', 'show'] as const) window.on(event as 'show', () => this.rest(false))
    // Electron destroys the window first and the sites in it after: a touch of it from a site's end throws, and the
    // app that quits stays behind the box of that error.
    window.on('closed', () => {
      this.hub = null
      this.tab = null
      this.full = false
      this.still.forget()
    })
  }

  /** The tab that has the keyboard: "back" and "reload" are its. */
  get keyed(): SiteTab | null {
    return this.tabHasKeys && this.tab !== null && !this.tab.isClosed ? this.tab : null
  }

  /** The hub's page in the window; `null` — the app's own screens are. */
  setHub(view: WebContentsView | null): void {
    if (this.hub !== null && this.hub !== view) this.window.contentView.removeChildView(this.hub)
    this.hub = view
    this.order = ''
    if (view === null) this.clear()
    this.lay()
  }

  /** The hub's page began anew: it says again where the tab stands. */
  clear(): void {
    this.covered = null
    if (this.tab !== null) this.take(this.tab)
  }

  listen(view: WebContentsView): void {
    view.webContents.on('before-mouse-event', (event, mouse) => {
      if (view === this.hub && this.route(mouse)) event.preventDefault()
    })
  }

  put(tab: SiteTab, box: Box): void {
    if (this.tab !== tab) {
      if (this.tab !== null) this.take(this.tab)
      this.tab = tab
    }
    this.box = box
    if (tab.window !== this.window) {
      tab.show(this.window)
      if (this.unseen) tab.rest(true)
    }
    this.lay()
  }

  private get unseen(): boolean {
    return !this.window.isVisible() || this.window.isMinimized()
  }

  private rest(on: boolean): void {
    const { tab } = this
    if (tab === null || tab.isClosed || on === tab.rests) return
    if (on) {
      this.still.drop()
      this.window.contentView.removeChildView(tab.view)
    }
    tab.rest(on)
    this.lay()
  }

  /** The tab goes off view, if it is the one here. */
  take(tab: SiteTab): void {
    if (this.tab !== tab) return
    this.still.drop()
    const had = this.tabHasKeys
    this.tab = null
    this.box = null
    this.tabHasKeys = false
    this.overTab = false
    this.mouse.clear()
    if (this.full) this.tabFullScreen(tab, false)
    // First, for a session's tab goes on in a window of its own.
    if (!tab.rests) this.window.contentView.removeChildView(tab.view)
    if (!tab.isClosed) tab.show(null)
    this.lay()
    if (had && this.window.isFocused()) this.hub?.webContents.focus()
  }

  cover(cover: AppTabCover): void {
    this.covered = cover
    if (cover === null) this.leaveTab()
    this.lay()
  }

  keys(tab: SiteTab, on: boolean): void {
    // A window that loses the focus keeps who had it.
    if (tab === this.tab && (on || this.window.isFocused())) this.tabHasKeys = on
  }

  leave(tab: SiteTab): void {
    if (tab !== this.tab) return
    this.tabHasKeys = false
    this.hub?.webContents.focus()
  }

  focus(): void {
    ;(this.keyed?.contents ?? this.hub?.webContents)?.focus()
  }

  tabFullScreen(tab: SiteTab, on: boolean): void {
    if (on ? tab !== this.tab : !this.full) return
    this.full = on
    this.setFullScreen(on)
    this.lay()
  }

  paint(color: string): void {
    this.color = color
    this.hub?.setBackgroundColor(this.tab === null ? color : CLEAR)
  }

  lay(): void {
    const { hub, box, window } = this
    if (hub === null) return
    const tab = this.tab?.rests === true ? null : this.tab
    const [width = 0, height = 0] = window.getContentSize()
    const top = this.top()
    hub.setBounds({ x: 0, y: top, width, height: height - top })
    if (tab !== null && box !== null) {
      const place = scaled(box, hub.webContents.getZoomFactor())
      tab.bounds(this.full ? { x: 0, y: 0, width, height } : { ...place, y: place.y + top })
    }
    const order = tab === null ? 'hub' : this.covered === null || this.full ? `hub ${tab.id}` : `${tab.id} hub`
    if (order !== this.order) this.arrange(order, hub, tab)
    this.still.lay()
  }

  /** The library takes a picture of the tab: until the answer is called the person sees it as it stands now. */
  hold(tab: SiteTab): Promise<() => void> {
    if (tab !== this.tab || tab.isClosed || tab.rests || this.unseen) return Promise.resolve(() => {})
    return this.still.hold(tab)
  }

  private arrange(order: string, hub: WebContentsView, tab: SiteTab | null): void {
    const { window } = this
    this.order = order
    hub.setBackgroundColor(tab === null ? this.color : CLEAR)
    // Added again a view goes on top, and only what changes its place is moved: the other one is not drawn anew.
    if (tab === null || order.endsWith(' hub')) {
      if (tab !== null && !window.contentView.children.includes(tab.view)) window.contentView.addChildView(tab.view)
      window.contentView.addChildView(hub)
    } else {
      if (!window.contentView.children.includes(hub)) window.contentView.addChildView(hub)
      window.contentView.addChildView(tab.view)
    }
  }

  /** Whether a mouse event of the hub's page is the tab's instead. */
  private route(mouse: Electron.MouseInputEvent): boolean {
    const { hub, tab, box, covered } = this
    if (hub === null || tab === null || box === null || covered === null || tab.isClosed) return false
    if (mouse.type === 'mouseLeave') this.leaveTab()
    const type = mouse.type === 'mouseDown' || mouse.type === 'mouseUp' || mouse.type === 'mouseMove' ? TYPES[mouse.type] : null
    if (type === null) return false
    const zoom = hub.webContents.getZoomFactor()
    const place = scaled(box, zoom)
    const cover = covered.boxes === null ? covered : { boxes: covered.boxes.map((each) => scaled(each, zoom)) }
    if (this.mouse.take(type, mouse, place, cover) === 'page') {
      this.leaveTab()
      return false
    }
    this.overTab = true
    tab.contents.sendInputEvent({ ...mouse, x: mouse.x - place.x, y: mouse.y - place.y })
    if (type === 'down') tab.contents.focus()
    // The page hears of the moves too: its own cursor and tips go by them.
    return type !== 'move'
  }

  private leaveTab(): void {
    if (!this.overTab) return
    this.overTab = false
    if (this.tab !== null && !this.tab.isClosed) this.tab.contents.sendInputEvent({ type: 'mouseLeave', x: -1, y: -1 })
  }
}
