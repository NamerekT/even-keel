import type { CDPSession, Page } from 'playwright-core'
import { notice, type Notice } from '../notice/notice.js'
import { Held, queueInput, type TabChannel, type TabFrame, type TabInput, type TabSink } from './live.js'
import { shortcutOf } from './shortcut.js'

const QUALITY = 60
/** An input the page does not take in this long no longer holds the next ones; the browser keeps their order. */
const INPUT_MS = 1_000
/** More input than this waiting is a page that stands still: the channel ends rather than grow. */
const MAX_QUEUE = 2_000

/** The picture and the input alone; the tab's files are `TabFiles`. */
type PageSink = Pick<TabSink, 'frame' | 'ended'>
type PageChannel = Pick<TabChannel, 'input' | 'close'>
/** Told of each input in its turn, right before the page gets it; `true` — the page does not get it. */
type Before = (input: TabInput) => Promise<boolean>

/**
 * The picture of a page for as long as it is watched, and a person's input into it (BTN-2208, `docs/browser/live.md`):
 * a CDP session of its own, beside the agent's calls and never waiting for them.
 */
export async function watchPage(page: Page, name: string, sink: PageSink, onClosed: () => void, before: Before = async () => false): Promise<PageChannel> {
  const cdp = await page.context().newCDPSession(page)
  const watched = new WatchedPage(page, cdp, name, sink, onClosed, before)
  try {
    await watched.start()
  } catch (error) {
    watched.close()
    throw error
  }
  return watched
}

class WatchedPage implements PageChannel {
  private closed = false
  private newest: TabFrame | undefined
  private sending = false
  private readonly queue: TabInput[] = []
  private typing: Promise<void> | undefined
  private readonly held = new Held()
  private readonly onClose = () => this.end(notice('browser.tabClosed', { name: this.name }))
  private readonly onCrash = () => this.end(notice('browser.tabCrashed', { name: this.name }))

  constructor(
    private readonly page: Page,
    private readonly cdp: CDPSession,
    private readonly name: string,
    private readonly sink: PageSink,
    private readonly onClosed: () => void,
    private readonly before: Before,
  ) {
    page.on('close', this.onClose)
    page.on('crash', this.onCrash)
  }

  async start(): Promise<void> {
    this.cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
      // At once, whether or not the frame is taken: past a few unconfirmed ones Chromium drops frames, the last one too.
      void this.cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {})
      if (this.closed) return
      const { deviceWidth: width, deviceHeight: height, pageScaleFactor: scale } = metadata
      // A picture taken of a part of the page is a frame too, of that part's size: left as the last one it would stay in view.
      const view = this.page.viewportSize()
      if (view !== null && (Math.round(width) !== view.width || Math.round(height) !== view.height)) return
      this.newest = { info: { width, height, scale }, jpeg: Buffer.from(data, 'base64') }
      void this.send()
    })
    await this.cast()
  }

  private async cast(): Promise<void> {
    await this.cdp.send('Page.startScreencast', { format: 'jpeg', quality: QUALITY, everyNthFrame: 1 })
  }

  /** After a picture was taken Chromium may send no frame of a new size, and the last one stays: a stream begun anew sends one at once. */
  private async resize(size: { width: number; height: number }): Promise<void> {
    await this.page.setViewportSize(size)
    if (this.closed) return
    await this.cdp.send('Page.stopScreencast')
    if (!this.closed) await this.cast()
  }

  input(batch: readonly TabInput[]): void {
    if (this.closed) return
    for (const input of batch) queueInput(this.queue, input)
    if (this.queue.length > MAX_QUEUE) return this.end(notice('browser.stuck', { name: this.name }))
    this.typing ??= this.type().finally(() => (this.typing = undefined))
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.newest = undefined
    this.queue.length = 0
    this.page.off('close', this.onClose)
    this.page.off('crash', this.onCrash)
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
      await this.cdp.send('Page.stopScreencast')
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
      let timer: NodeJS.Timeout | undefined
      const late = new Promise<void>((resolve) => (timer = setTimeout(resolve, INPUT_MS)))
      const input = next
      await Promise.race([this.before(input).catch(() => false).then((done) => (done ? undefined : this.dispatch(input))).catch(() => {}), late])
      clearTimeout(timer)
    }
  }

  private async dispatch(input: TabInput): Promise<void> {
    this.held.note(input)
    if (input.kind === 'go' || input.kind === 'url' || input.kind === 'name' || input.kind === 'pick') return
    if (input.kind === 'look' || input.kind === 'point' || input.kind === 'marks' || input.kind === 'show') return
    if (input.kind === 'size') return this.resize({ width: input.width, height: input.height })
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
