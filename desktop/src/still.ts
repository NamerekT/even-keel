import { WebContentsView, type BaseWindow, type NativeImage } from 'electron'
import { within } from '../../src/browser/wait.js'

/** What the still is waited for at most: a window nobody sees draws nothing. */
const DRAW_MS = 500
const QUALITY = 95
const PAGE = 'data:text/html,<body style="margin:0;overflow:hidden"><img alt="" style="display:block;width:100vw;height:100vh">'
const PAINT = `async (src) => {
  const image = document.querySelector('img')
  if (src === null) image.removeAttribute('src')
  else {
    image.src = src
    await image.decode()
  }
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
}`

export interface StillView {
  view: WebContentsView
  /** `null` — nothing, and what is under it is seen. */
  draw(picture: NativeImage | null): Promise<void>
  focused(): boolean
  end(): void
}

export function stillView(): StillView {
  const view = new WebContentsView({ webPreferences: { sandbox: true, backgroundThrottling: false } })
  view.setBackgroundColor('#00000000')
  const contents = view.webContents
  const loaded = contents.loadURL(PAGE)
  return {
    view,
    draw: async (picture) => {
      await loaded
      const source = picture === null ? null : `data:image/jpeg;base64,${picture.toJPEG(QUALITY).toString('base64')}`
      await within(contents.executeJavaScript(`(${PAINT})(${JSON.stringify(source)})`), DRAW_MS)
    },
    focused: () => contents.isFocused(),
    end: () => contents.close(),
  }
}

/** A tab a still is laid over. */
export interface Pictured {
  view: WebContentsView
  contents: { focus(): void }
  /** The view as it stands; `undefined` — it gives no picture. */
  snap(): Promise<NativeImage | undefined>
  /** Resolves once the site is drawn as it is again. */
  redrawn(): Promise<unknown>
}

/**
 * A picture of the tab on view laid over it while the library takes its own: for that time Chromium shrinks the view to
 * what is pictured, or draws the page from its top, and the person would see it (`docs/desktop/tabs.md`).
 */
export class Still {
  private made: StillView | null = null
  /** The tab it lies over; `null` — it is not up. */
  private over: Pictured | null = null
  private holds = 0
  /** Grows when it is taken away at once: what was on its way then is left. */
  private dropped = 0
  private turn: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly window: BaseWindow,
    private readonly make: () => StillView,
  ) {}

  /** Resolves once the still is up; it stays until every answer of this has been called. */
  async hold(tab: Pictured): Promise<() => void> {
    this.holds++
    const dropped = this.dropped
    await this.next(() => this.put(tab, dropped))
    let held = true
    return () => {
      if (!held) return
      held = false
      if (--this.holds === 0) void this.release().catch(() => {})
    }
  }

  /** The views have been laid anew: it goes right over its tab again, at its place. */
  lay(): void {
    const { over, made } = this
    if (over === null || made === null) return
    const { contentView } = this.window
    const others = contentView.children.filter((each) => each !== made.view)
    const at = others.indexOf(over.view) + 1
    if (contentView.children[at] !== made.view) contentView.addChildView(made.view, at)
    made.view.setBounds(over.view.getBounds())
  }

  /** The tab is no longer on view. */
  drop(): void {
    this.dropped++
    if (this.over !== null && this.made !== null) this.window.contentView.removeChildView(this.made.view)
    // Out of the window it draws nothing anew, and would come back with this picture.
    this.forget()
  }

  /** The window is gone, or the view is of no more use: nothing of the window is touched. */
  forget(): void {
    this.over = null
    this.made?.end()
    this.made = null
  }

  private async put(tab: Pictured, dropped: number): Promise<void> {
    if (this.over === tab || dropped !== this.dropped) return
    const picture = await tab.snap()
    if (picture === undefined || dropped !== this.dropped) return
    const made = (this.made ??= this.make())
    this.over = tab
    this.lay()
    await made.draw(picture)
  }

  private async release(): Promise<void> {
    const tab = this.over
    if (tab === null) return
    await tab.redrawn()
    await this.next(async () => {
      const { made } = this
      if (this.holds > 0 || this.over !== tab || made === null) return
      // Cleared first: added again, a view shows its last frame until it draws the next one.
      await made.draw(null)
      if (this.over !== tab) return
      const focused = made.focused()
      this.over = null
      this.window.contentView.removeChildView(made.view)
      // A press on the still took the keyboard from the site.
      if (focused) tab.contents.focus()
    })
  }

  private next(work: () => Promise<void>): Promise<unknown> {
    this.turn = this.turn.then(work).catch(() => {})
    return this.turn
  }
}
