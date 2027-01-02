import type { CDPSession, Page } from 'playwright-core'
import { fail, notice, type Notice } from '../notice/notice.js'
import type { Capture } from './capture.js'
import { FileDrag } from './drag.js'
import type { Hidden } from './hidden.js'
import { FramedFields } from './mirror-fields.js'
import { Mirror } from './mirror.js'
import { PICTURE, type Cast, type PageAsset } from './mirror-shape.js'
import { Held, queueInput, type DropAt, type TabChannel, type TabFrame, type TabInput, type TabSink } from './live.js'
import { shortcutOf } from './shortcut.js'
import { isShot, onShots } from './shots.js'
import { Verify, type VerifyDeps } from './mirror-verify.js'
import { Video } from './video.js'
import { within } from './wait.js'

const QUALITY = 60
/** An input the page does not take in this long no longer holds the next ones; the browser keeps their order. */
const INPUT_MS = 1_000
/** More input than this waiting is a page that stands still: the channel ends rather than grow. */
const MAX_QUEUE = 2_000

/**
 * The parts of a mirror that only a picture shows: while they move fast, every fourth frame of the page is enough. Not
 * always, for of a page that stands still Chromium then sends none, and of one that stopped not its last.
 */
const PARTS_EACH = 4
const BUSY_FRAMES = 10
const BUSY_MS = 500
/** A panel dragged wider changes the size of its page many times: the stream begins anew once it is still. */
const RESIZED_MS = 100
/** At a fractional scale of the screen a native view is drawn up to a pixel off the size it was given. */
const ROUNDED = 1
/** The frame of a headless window on macOS, and the least width a window takes there (BTN-2690). */
const MAC_FRAME = 87
const MIN_WINDOW = 500
const DRAWN = 'new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())))'
/** A page out of sight draws nothing: it is not waited for longer. */
const DRAWN_MS = 250
/** A second in all. */
const SWAP_MS = 20
const SWAP_TRIES = 50

/** The pictures of a page whose video sleeps only tell that something moves: as small as they come. */
const WATCHMAN = { quality: 10, maxWidth: 64, maxHeight: 64 }
/** The watchman's first frame may hold a change already: this is enough for the video to get it too, and then it stays awake. */
const DOZE_MS = 120
/** The video stays awake, and a mirrored page keeps drawing, so long after a person's last input. */
export const HAND_MS = 5_000

/** The picture, the mirror and the input alone; the tab's files are `TabFiles`. */
type PageSink = Pick<TabSink, 'frame' | 'video' | 'sound' | 'mirror' | 'ended'>
type PageChannel = Pick<TabChannel, 'input' | 'close'> & Required<Pick<TabChannel, 'cast' | 'asset' | 'key'>> & {
  /** The page got another size by itself. */
  resized(): void
  /** Gives a person's files, by their paths, to the place of the page (BTN-2814). */
  drop(at: DropAt, paths: string[]): Promise<void>
}
/** Told of each input in its turn, right before the page gets it; `true` — the page does not get it. */
type Before = (input: TabInput) => Promise<boolean>

interface Size {
  width: number
  height: number
}

export interface WatchOptions {
  cast?: Cast
  hidden?: Hidden
  /** `before` gives the page its size itself. */
  sized?: boolean
  /** The size of the page where the library does not know it: its `viewportSize()` is `null` for a page it did not size. */
  sizeOf?: () => Size | undefined
  /** Takes the page as video (BTN-2480); without it, or where it fails, a viewer who wants one gets pictures. */
  capture?: Capture
  /** Gives the page the theme of who looks at it (`Cast.dark`), before anything is taken of it. */
  paint?: (dark: boolean) => Promise<void>
  /** Told when the watching begins, what the viewer is shown from then on, and when it ends. */
  shown?: (event: string) => void
  /** Where a check of the mirror tells what it found; without it none is made. */
  verify?: Pick<VerifyDeps, 'log' | 'exact'>
}

/**
 * The picture of a page for as long as it is watched, and a person's input into it (BTN-2208, `docs/browser/live.md`):
 * a CDP session of its own, beside the agent's calls and never waiting for them.
 */
export async function watchPage(page: Page, name: string, sink: PageSink, onClosed: () => void, before: Before = async () => false, { cast = PICTURE, hidden, sized = false, sizeOf, paint, capture, verify, shown }: WatchOptions = {}): Promise<PageChannel> {
  const cdp = await page.context().newCDPSession(page)
  const watched = new WatchedPage(page, cdp, name, sink, onClosed, before, hidden, sized, sizeOf, paint, capture, verify, shown)
  try {
    await watched.start(cast)
  } catch (error) {
    watched.close()
    throw error
  }
  return watched
}

class WatchedPage implements PageChannel {
  private closed = false
  private newest: TabFrame | undefined
  /** The last frame a mirror took parts of. */
  private parted: TabFrame | undefined
  private readonly fields: FramedFields
  private sending = false
  private readonly queue: TabInput[] = []
  private typing: Promise<void> | undefined
  private readonly held = new Held()
  private want: Cast = { picture: false, mirror: false }
  /** Every which frame is cast now; 0 — none, `watchman` — only to see that the page moves. */
  private each: number | 'watchman' = 0
  private video: Video | undefined
  /** How the page is shown, as the log was told last. */
  private told: string | undefined
  /** `shown` — it goes, and pictures are not needed beside it; `resting` — the page stands still and the watchman is on its way; `asleep`. */
  private film: 'none' | 'opening' | 'shown' | 'resting' | 'asleep' | 'failed' = 'none'
  private mirror: Mirror | undefined
  private readonly verify: Verify | undefined
  /** The parts move fast. */
  private busy = false
  private counted: number[] = []
  private calms: NodeJS.Timeout | undefined
  private stills: NodeJS.Timeout | undefined
  private dozes: NodeJS.Timeout | undefined
  private rests: NodeJS.Timeout | undefined
  private touchedAt = 0
  /** Runs while a person's hand is in the mirrored tab. */
  private hand: NodeJS.Timeout | undefined
  private casting: Promise<void> = Promise.resolve()
  /** From the start of a picture until the stream begun anew after it: a frame may be that picture, blown up to the size of the page. */
  private shot = false
  /** When the stream before the one that goes now was stopped: Chromium encodes a frame aside, and one of it may come after. */
  private since = 0
  private readonly noShots: () => void
  /** How far the page moved what is pressed from where the mirror shows it; `null` — the press went to nothing. */
  private aside: { x: number; y: number } | null = { x: 0, y: 0 }
  /** The files the person holds over the page. */
  private readonly drag: FileDrag
  private readonly onClose = () => this.end(notice('browser.tabClosed', { name: this.name }))
  private readonly onCrash = () => this.end(notice('browser.tabCrashed', { name: this.name }))

  constructor(
    private readonly page: Page,
    private readonly cdp: CDPSession,
    private readonly name: string,
    private readonly sink: PageSink,
    private readonly onClosed: () => void,
    private readonly before: Before,
    private readonly hidden: Hidden | undefined,
    private readonly sized: boolean,
    private readonly sizeOf: WatchOptions['sizeOf'],
    private readonly paint: WatchOptions['paint'],
    private readonly capture: Capture | undefined,
    verify: WatchOptions['verify'],
    private readonly shown: WatchOptions['shown'],
  ) {
    this.verify = verify && new Verify({ ...verify, url: () => page.url(), look: async () => this.mirror?.look(), redraw: async () => this.mirror?.redraw() })
    this.drag = new FileDrag(page, cdp)
    this.fields = new FramedFields(page, () => this.refielded())
    page.on('close', this.onClose)
    page.on('crash', this.onCrash)
    this.noShots = onShots(page, (taking) => {
      if (taking) {
        this.shot = true
        this.video?.hold(true)
      } else void this.anew(true)
    })
  }

  async start(cast: Cast): Promise<void> {
    this.cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
      // At once, whether or not the frame is taken: past a few unconfirmed ones Chromium drops frames, the last one too.
      void this.cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {})
      // `timestamp` is when the frame was taken, by the clock of this computer, where the browser runs.
      if (this.closed || (metadata.timestamp !== undefined && metadata.timestamp * 1000 < this.since)) return
      if (this.film === 'resting' || this.film === 'asleep') this.watch()
      if (this.shot || this.each === 'watchman') return
      const { deviceWidth: width, deviceHeight: height, pageScaleFactor: scale } = metadata
      // A picture taken past `shoot` is a frame too, of its part's size: left as the last one it would stay in view.
      const view = this.viewed
      if (view !== undefined && (Math.abs(width - view.width) > ROUNDED || Math.abs(height - view.height) > ROUNDED)) return
      this.pace()
      void this.framed({ info: { width, height, scale }, jpeg: Buffer.from(data, 'base64') })
    })
    await this.recast(cast)
  }

  /** A frame while the video rests: the first is how the page stands, any after it — that it moves. */
  private watch(): void {
    if (this.film === 'resting') {
      this.film = 'asleep'
      this.dozes = setTimeout(() => this.video?.sleep(), DOZE_MS)
      return
    }
    this.wake()
  }

  private wake(): void {
    clearTimeout(this.dozes)
    this.film = 'shown'
    this.video?.wake()
    void this.recast(this.want).catch(() => {})
  }

  /** What a person does is about to change the page: woken by the change itself the video would show it a third of a second late. */
  private touched(): void {
    this.touchedAt = Date.now()
    if (this.film === 'resting' || this.film === 'asleep') this.wake()
    if (this.mirror !== undefined) this.keepDrawing()
  }

  /**
   * A tab behind another one of its browser draws some three frames a second, and Chromium gives the page a move of the
   * mouse or a wheel only with a frame. A mirror takes no pictures that would make the tab draw, so while a hand is in it
   * the smallest stream does (BTN-2753).
   */
  private keepDrawing(): void {
    clearTimeout(this.hand)
    this.hand = setTimeout(() => {
      this.hand = undefined
      this.reframe()
    }, HAND_MS)
    this.reframe()
  }

  private reframe(): void {
    this.casting = this.casting.then(() => this.frames()).catch(() => {})
  }

  /** The page stands still, and its video may rest unless a hand is in the tab. */
  private rest(): void {
    clearTimeout(this.rests)
    if (this.closed || this.film !== 'shown') return
    const left = this.touchedAt + HAND_MS - Date.now()
    if (left > 0) {
      this.rests = setTimeout(() => this.rest(), left)
      return
    }
    this.film = 'resting'
    void this.recast(this.want).catch(() => {})
  }

  private pace(): void {
    clearTimeout(this.calms)
    if (this.want.picture || this.closed || this.film === 'shown') return
    const turn = (busy: boolean) => {
      this.busy = busy
      this.counted = []
      void this.recast(this.want).catch(() => {})
    }
    if (this.busy) this.calms = setTimeout(() => turn(false), BUSY_MS)
    else {
      const now = Date.now()
      this.counted = [...this.counted.filter((at) => at > now - BUSY_MS), now]
      if (this.counted.length >= BUSY_FRAMES) turn(true)
    }
  }

  /** With the mirror on, a frame says where in it the parts are that only a picture shows. */
  private async framed(frame: TabFrame): Promise<void> {
    const boxes = this.mirror === undefined ? undefined : await this.mirror.boxes()
    if (this.closed || (!this.want.picture && !boxes?.length)) return
    this.newest = boxes === undefined ? frame : { ...frame, info: { ...frame.info, boxes: this.fields.of(boxes) } }
    this.parted = boxes === undefined ? undefined : this.newest
    void this.send()
  }

  /** The fields of its frames have come or moved: the last picture with parts goes once more with them. */
  private refielded(): void {
    const { parted } = this
    if (this.closed || this.mirror === undefined || parted?.info.boxes === undefined) return
    this.parted = { ...parted, info: { ...parted.info, boxes: this.fields.with(parted.info.boxes) } }
    this.newest = this.parted
    void this.send()
  }

  cast(next: Cast): void {
    void this.recast(next).catch(() => {})
  }

  asset(url: string): Promise<PageAsset | undefined> {
    return this.mirror?.asset(url) ?? Promise.resolve(undefined)
  }

  /** How the page is shown, told when it changes; a video that only rests is shown still. */
  private tellShown(why: string): void {
    const filmed = this.film === 'shown' || this.film === 'resting' || this.film === 'asleep'
    const how = this.want.mirror ? 'mirror' : filmed ? 'video' : this.want.picture ? 'pictures' : undefined
    if (how === undefined || how === this.told) return
    this.shown?.(this.told === undefined ? `watched as ${how}` : `shown as ${how}, was ${this.told}: ${why}`)
    this.told = how
  }

  private recast(next: Cast, why = 'the viewer switched'): Promise<void> {
    const done = this.casting.then(async () => {
      if (this.closed) return
      const { full, dark, ...want } = next
      this.want = want
      if (dark !== undefined) await this.paint?.(dark)
      this.filmed()
      if (want.mirror && this.mirror === undefined) {
        const mirror = new Mirror(this.page, this.cdp, this.hidden, {
          batch: (batch) => this.sink.mirror?.(batch) ?? Promise.resolve(),
          changed: () => void this.recast(this.want).catch(() => {}),
        })
        this.mirror = mirror
        await mirror.start()
      } else if (want.mirror && full === true) await this.mirror!.full()
      else if (!want.mirror && this.mirror !== undefined) {
        const { mirror } = this
        this.mirror = undefined
        await mirror.stop()
      }
      await this.frames()
      this.tellShown(why)
    })
    this.casting = done.catch(() => {})
    return done
  }

  key(): void {
    this.video?.key()
  }

  private get viewed(): Size | undefined {
    return this.page.viewportSize() ?? this.sizeOf?.()
  }

  /** Begins or ends the capture as the viewers want it: the video, the sound or both. One that failed is not tried again for them. */
  private filmed(): void {
    const { sink } = this
    const density = sink.video === undefined ? undefined : this.want.video?.density
    const sound = sink.sound !== undefined && this.want.sound === true
    if (density === undefined && !sound) {
      this.video?.close()
      this.video = undefined
      this.film = 'none'
      return
    }
    if (this.video !== undefined) {
      this.video.wants({ ...(density !== undefined && { density }), sound })
      if (density === undefined) this.film = 'none'
      else if (this.film === 'none') this.film = 'opening'
      return
    }
    const size = this.viewed
    if (this.film === 'failed' || this.capture === undefined || size === undefined) return
    const again = (why: string) => void this.recast(this.want, why).catch(() => {})
    const failed = (error: unknown) => {
      if (this.video !== video || this.closed) return
      this.video = undefined
      this.film = 'failed'
      this.shown?.(`the video failed: ${error instanceof Error ? error.message : String(error)}`)
      void sink.video?.(null).catch(() => {})
      again('the video failed')
    }
    const video = new Video(this.capture, this.page, sink, {
      opened: () => this.laid(),
      shown: () => {
        this.film = 'shown'
        again('the video started')
      },
      still: () => {
        const rest = () => (this.film === 'asleep' ? this.video?.sleep() : this.rest())
        // On a busy machine the window's size may come after `opened`: a page laid out anew gives a frame, and is still later.
        void this.laid().then(rest, rest)
      },
      failed,
    }, size, { ...(density !== undefined && { density }), sound })
    this.video = video
    this.film = density === undefined ? 'none' : 'opening'
    if (isShot(this.page)) video.hold(true)
    video.start().catch(failed)
  }

  /**
   * A tab behind another one, the hidden page too, gets the window's size from Chromium as its capture begins: the page
   * keeps the size it was given, but the video would show the window's, with black around it. A headless window on macOS
   * has a frame that the library does not count, and its view comes that much short of the page (BTN-2690).
   */
  private async laid(): Promise<void> {
    const size = this.viewed
    if (this.closed || size === undefined || isShot(this.page)) return
    // The window makes room for its frame, or its own late resize takes the view's size back. A narrower one than it
    // takes would widen the view by that resize instead.
    if (process.platform === 'darwin' && this.page.viewportSize() !== null && size.width >= MIN_WINDOW) {
      const { windowId } = await this.cdp.send('Browser.getWindowForTarget')
      await this.cdp.send('Browser.setWindowBounds', { windowId, bounds: { width: size.width, height: size.height + MAC_FRAME } })
    }
    await this.cdp.send('Emulation.setVisibleSize', { width: size.width, height: size.height })
  }

  private get wanted(): number | 'watchman' {
    const filmed = this.film === 'shown' || this.film === 'resting' || this.film === 'asleep'
    if (this.want.picture && !(filmed && this.want.video?.alone === true)) return 1
    if (this.mirror?.pictures === true) return this.busy ? PARTS_EACH : 1
    return this.film === 'resting' || this.film === 'asleep' || (this.hand !== undefined && this.film !== 'shown') ? 'watchman' : 0
  }

  private async frames(again = false): Promise<void> {
    const each = this.wanted
    if (each === this.each && !again) return
    if (this.each !== 0) await this.cdp.send('Page.stopScreencast')
    // Here, not at the next start: the page is given its size between the two, and a late frame comes meanwhile.
    this.since = Date.now()
    this.each = each
    // Before the start: its frame may come ahead of the answer.
    this.shot = isShot(this.page)
    // A page given a size, or a tab that has gone nowhere yet, may be short of it on macOS (`laid`).
    if (each !== 'watchman' && this.page.viewportSize() !== null) await this.laid()
    if (each === 0 || this.closed) return
    // The browser draws at twice the density for the video: a picture is the page's own size.
    const size = this.viewed
    const asked = each === 'watchman' ? { ...WATCHMAN, everyNthFrame: 1 } : { quality: QUALITY, everyNthFrame: each, ...(size !== undefined && { maxWidth: size.width, maxHeight: size.height }) }
    await this.stream({ format: 'jpeg', ...asked })
  }

  /**
   * A navigation that lands right now leaves no page to attach to for a moment, and the start is refused: a tab opened
   * for a person loads while it is watched (BTN-2690).
   */
  private async stream(asked: { format: 'jpeg'; quality: number; everyNthFrame: number; maxWidth?: number; maxHeight?: number }): Promise<void> {
    for (let left = SWAP_TRIES; ; left--) {
      try {
        return void (await this.cdp.send('Page.startScreencast', asked))
      } catch (error) {
        if (left === 0 || this.closed || !String(error).includes('Not attached to an active page')) throw error
        await new Promise((resolve) => setTimeout(resolve, SWAP_MS))
      }
    }
  }

  /** After a picture was taken Chromium may send no frame of a new size, nor of a change, and the last one stays: a stream begun anew sends one at once. */
  private async resize(size: { width: number; height: number }): Promise<void> {
    // The video of the size before would show the new page squeezed.
    this.video?.hold(true)
    if (!this.sized) await this.page.setViewportSize(size)
    await this.anew()
  }

  resized(): void {
    clearTimeout(this.stills)
    if (!this.closed) this.stills = setTimeout(() => void this.anew(), RESIZED_MS)
  }

  private anew(drawn = false): Promise<void> {
    if (this.closed) return this.casting
    const begin = async () => {
      // Until the page has drawn itself whole again, a stream begins with the picture of the part.
      if (drawn && (this.each !== 0 || this.video !== undefined)) await within(this.page.evaluate(DRAWN).catch(() => {}), DRAWN_MS)
      this.refilm()
      await this.frames(true)
    }
    this.casting = this.casting.then(begin).catch(() => {})
    return this.casting
  }

  /** The video goes on after a picture of a part or at another size of the page. */
  private refilm(): void {
    const size = this.viewed
    if (this.video === undefined || isShot(this.page)) return
    clearTimeout(this.dozes)
    if (this.film === 'resting' || this.film === 'asleep') this.film = 'shown'
    // The capture may have begun during the picture.
    void this.laid().catch(() => {})
    if (size !== undefined) this.video.resize(size)
    this.video.hold(false)
  }

  input(batch: readonly TabInput[]): void {
    if (this.closed) return
    if (batch.some(({ kind }) => kind !== 'check')) this.touched()
    for (const input of batch) queueInput(this.queue, input)
    if (this.queue.length > MAX_QUEUE) return this.end(notice('browser.stuck', { name: this.name }))
    this.typing ??= this.type().finally(() => (this.typing = undefined))
  }

  async drop(at: DropAt, paths: string[]): Promise<void> {
    if (this.closed) throw fail('browser.tabClosed', { name: this.name })
    this.touched()
    // After the input that came before it, the hovering above all.
    await this.typing
    const now = at.on === undefined ? undefined : await this.mirror?.placeOf(at.on)
    if (now === null) throw fail('browser.dropGone', {})
    await this.drag.drop({ ...at, ...(now !== undefined && { x: now.x, y: now.y }) }, paths)
    this.held.note({ kind: 'drag', type: 'leave' })
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    clearTimeout(this.calms)
    clearTimeout(this.stills)
    clearTimeout(this.dozes)
    clearTimeout(this.rests)
    clearTimeout(this.hand)
    this.newest = undefined
    this.queue.length = 0
    this.fields.stop()
    this.noShots()
    this.video?.close()
    this.page.off('close', this.onClose)
    this.page.off('crash', this.onCrash)
    if (this.told !== undefined) this.shown?.('no longer watched')
    void this.letGo()
    this.onClosed()
  }

  private end(why: Notice): void {
    if (this.closed) return
    this.close()
    this.sink.ended(why)
  }

  private async letGo(): Promise<void> {
    try {
      await this.casting
      if (this.each !== 0) await this.cdp.send('Page.stopScreencast')
      await this.mirror?.stop()
      await this.typing
      for (const input of this.held.release()) await this.dispatch(input)
    } catch {
      // The page is gone, and what was held with it.
    }
    await this.cdp.detach().catch(() => {})
  }

  private async send(): Promise<void> {
    if (this.sending) return
    this.sending = true
    try {
      while (this.newest !== undefined) {
        const frame = this.newest
        this.newest = undefined
        await this.sink.frame(frame)
      }
    } catch {
      // The way of the frames broke: whoever carries them closes the channel.
    } finally {
      this.sending = false
    }
  }

  private async type(): Promise<void> {
    for (let next = this.queue.shift(); next !== undefined; next = this.queue.shift()) {
      // Beside the queue: it takes a second, and the hand does not wait for it.
      if (next.kind === 'check') {
        void this.verify?.check(next.look).catch(() => {})
        continue
      }
      let timer: NodeJS.Timeout | undefined
      const late = new Promise<void>((resolve) => (timer = setTimeout(resolve, INPUT_MS)))
      const work = async () => {
        const input = await this.placed(next)
        if (input !== undefined && !(await this.before(input).catch(() => false))) await this.dispatch(input)
      }
      await Promise.race([work().catch(() => {}), late])
      clearTimeout(timer)
    }
  }

  /** A press in the mirror, at the place of its element in the page as it stands; `undefined` — the element is gone. */
  private async placed(input: TabInput): Promise<TabInput | undefined> {
    if (input.kind === 'drag' && input.type === 'over' && input.on !== undefined) {
      const now = await this.mirror?.placeOf(input.on)
      return now === null ? undefined : { ...input, ...(now !== undefined && { x: now.x, y: now.y }) }
    }
    if (input.kind !== 'mouse' && input.kind !== 'touch') return input
    const at = input.kind === 'mouse' ? input : input.points[0]
    if (input.on !== undefined && at !== undefined) {
      const now = await this.mirror?.placeOf(input.on)
      this.aside = now === undefined ? { x: 0, y: 0 } : now === null ? null : { x: now.x - at.x, y: now.y - at.y }
    }
    const { aside } = this
    const ends = input.type === 'up' || input.type === 'cancel' || (input.kind === 'touch' && input.points.length === 0)
    if (ends) this.aside = { x: 0, y: 0 }
    if (aside === null) return undefined
    if (aside.x === 0 && aside.y === 0) return input
    const moved = <T extends { x: number; y: number }>(point: T): T => ({ ...point, x: point.x + aside.x, y: point.y + aside.y })
    return input.kind === 'mouse' ? moved(input) : { ...input, points: input.points.map(moved) }
  }

  /** `true` — the page held an element on the full screen and holds it no more. */
  private async leftFullscreen(): Promise<boolean> {
    const expression = 'document.fullscreenElement ? document.exitFullscreen().then(() => true, () => false) : false'
    const left = this.cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }).then(({ result }) => result.value === true, () => false)
    return (await within(left, DRAWN_MS)) === true
  }

  private async dispatch(input: TabInput): Promise<void> {
    this.held.note(input)
    if (input.kind === 'go' || input.kind === 'url' || input.kind === 'name' || input.kind === 'pick') return
    if (input.kind === 'look' || input.kind === 'point' || input.kind === 'marks' || input.kind === 'show' || input.kind === 'check') return
    if (input.kind === 'size') return this.resize({ width: input.width, height: input.height })
    if (input.kind === 'scroll') return this.mirror?.scroll(input)
    if (input.kind === 'caret') return this.mirror?.caret(input)
    if (input.kind === 'drag') return input.type === 'over' ? this.drag.over(input) : this.drag.leave()
    if (input.kind === 'text') return void (await this.cdp.send('Input.insertText', { text: input.text }))
    if (input.kind === 'touch') {
      // One finger of several lifted is a move without it: to CDP an end is the end of them all.
      const type = input.type === 'cancel' ? 'touchCancel' : input.points.length === 0 ? 'touchEnd' : input.type === 'start' ? 'touchStart' : 'touchMove'
      return void (await this.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchCancel' ? [] : input.points }))
    }
    const modifiers = input.mods ?? 0
    if (input.kind === 'wheel') {
      return void (await this.cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: input.x, y: input.y, deltaX: input.dx, deltaY: input.dy, modifiers }))
    }
    if (input.kind === 'mouse') {
      const { type, x, y } = input
      const button = type === 'move' ? (this.held.dragging() ?? 'none') : (input.button ?? 'left')
      const cdpType = type === 'move' ? 'mouseMoved' : type === 'down' ? 'mousePressed' : 'mouseReleased'
      return void (await this.cdp.send('Input.dispatchMouseEvent', { type: cdpType, x, y, button, buttons: this.held.mask(), clickCount: type === 'move' ? 0 : (input.clicks ?? 1), modifiers }))
    }
    const { key, code, keyCode, text, location = 0 } = input
    // Escape of a full screen is the browser's own key, and one sent over CDP never reaches it.
    if (key === 'Escape' && input.type === 'down' && !modifiers && (await this.leftFullscreen())) return
    await this.cdp.send('Input.dispatchKeyEvent', {
      type: input.type === 'up' ? 'keyUp' : text === undefined ? 'rawKeyDown' : 'keyDown',
      key,
      code,
      windowsVirtualKeyCode: keyCode,
      location,
      isKeypad: location === 3,
      autoRepeat: input.repeat === true,
      ...shortcutOf(input, process.platform),
      ...(input.type === 'down' && text !== undefined && { text, unmodifiedText: text }),
    })
  }
}
