import type { Page } from 'playwright-core'
import type { Capture, CapturedFrame, CaptureEvents, Capturing } from './capture.js'
import type { TabSink } from './live.js'
import { Pace } from './pace.js'

interface Size {
  width: number
  height: number
}

export interface VideoEvents extends Pick<CaptureEvents, 'opened'> {
  /** The first piece is on its way: pictures are not needed beside it. */
  shown(): void
  /** The page stands still: once `asleep`, only `wake` brings the video back. */
  still(): void
  failed(why: string): void
}

/** The video of one watched tab (BTN-2480): as many pieces as its way takes, the newest of the page at each. */
export class Video {
  private capturing: Capturing | undefined
  private readonly pace = new Pace()
  private granted = 0
  private closed = false
  private last = 0
  private size: Size

  constructor(
    private readonly capture: Capture,
    private readonly page: Page,
    private readonly sink: NonNullable<TabSink['video']>,
    private readonly events: VideoEvents,
    size: Size,
    private density: number,
  ) {
    this.size = size
  }

  async start(): Promise<void> {
    const { page, size, density } = this
    const capturing = await this.capture.start(page, { ...size, density }, {
      opened: () => this.events.opened(),
      frame: (frame) => this.take(frame),
      still: () => this.events.still(),
      failed: (why) => {
        if (this.closed) return
        this.closed = true
        this.events.failed(why)
      },
    })
    if (this.closed) return capturing.close()
    this.capturing = capturing
    // Changed while the hidden page was opening.
    if (this.size !== size || this.density !== density) this.again()
    this.grant()
  }

  wants(density: number): void {
    if (density === this.density) return
    this.density = density
    this.again()
  }

  resize(size: Size): void {
    if (size.width === this.size.width && size.height === this.size.height) return
    this.size = size
    this.again()
  }

  private again(): void {
    this.capturing?.resize({ ...this.size, density: this.density })
  }

  key(): void {
    this.capturing?.key()
  }

  sleep(): void {
    this.capturing?.sleep()
  }

  wake(): void {
    this.capturing?.wake()
  }

  hold(on: boolean): void {
    this.capturing?.hold(on)
  }

  close(): void {
    this.closed = true
    this.capturing?.close()
  }

  private take({ n, key, codec, width, height, body }: CapturedFrame): void {
    if (this.closed) return
    this.last = n
    this.pace.sent(n)
    this.sink({ info: { width, height, scale: 1 }, key, codec, body }).then(
      () => {
        this.pace.arrived(n)
        this.grant()
      },
      // The way broke: whoever carries the video closes the channel.
      () => {},
    )
    if (n === 1) this.events.shown()
    this.grant()
  }

  private grant(): void {
    const limit = this.last + this.pace.free
    if (this.closed || limit <= this.granted) return
    this.granted = limit
    this.capturing?.grant(limit, this.pace.slow)
  }
}
