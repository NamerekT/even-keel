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

/** What is wanted of the capture: the video at this density, none without it, and the tab's sound. */
export interface Taken {
  density?: number
  sound?: boolean
}

/**
 * The capture of one watched tab (BTN-2480): its video, as many pieces as its way takes, the newest of the page at each,
 * and its sound (BTN-2481), with the video or alone.
 */
export class Video {
  private capturing: Capturing | undefined
  private readonly pace = new Pace()
  private granted = 0
  private closed = false
  /** A piece is on its way since the video was last asked for. */
  private shown = false
  private last = 0
  private size: Size
  private density: number | undefined
  private sound: boolean

  constructor(
    private readonly capture: Capture,
    private readonly page: Page,
    private readonly sink: Pick<TabSink, 'video' | 'sound'>,
    private readonly events: VideoEvents,
    size: Size,
    { density, sound = false }: Taken,
  ) {
    this.size = size
    this.density = density
    this.sound = sound
  }

  async start(): Promise<void> {
    const { page, size, density, sound } = this
    const capturing = await this.capture.start(page, this.picture(), {
      opened: () => this.events.opened(),
      frame: (frame) => this.take(frame),
      still: () => this.events.still(),
      sound: (packets) => void (this.closed || !this.sound || this.sink.sound?.(packets)),
      failed: (why) => {
        if (this.closed) return
        this.closed = true
        this.events.failed(why)
      },
    }, sound)
    if (this.closed) return capturing.close()
    this.capturing = capturing
    // Changed while the hidden page was opening.
    if (this.sound !== sound) capturing.hear(this.sound)
    if (this.size !== size || this.density !== density) this.again()
    this.grant()
  }

  wants({ density, sound = false }: Taken): void {
    if (sound !== this.sound) {
      this.sound = sound
      this.capturing?.hear(sound)
    }
    if (density === this.density) return
    this.density = density
    if (density === undefined) this.shown = false
    this.again()
    this.grant()
  }

  resize(size: Size): void {
    if (size.width === this.size.width && size.height === this.size.height) return
    this.size = size
    // A capture of the sound alone has no picture to begin anew.
    if (this.density !== undefined) this.again()
  }

  private picture() {
    return this.density === undefined ? null : { ...this.size, density: this.density }
  }

  private again(): void {
    this.capturing?.resize(this.picture())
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
    // One made before the video was given up: sent, it would hold the pictures back.
    if (this.density === undefined) return
    this.pace.sent(n)
    this.sink.video!({ info: { width, height, scale: 1 }, key, codec, body }).then(
      () => {
        this.pace.arrived(n)
        this.grant()
      },
      // The way broke: whoever carries the video closes the channel.
      () => {},
    )
    if (!this.shown) {
      this.shown = true
      this.events.shown()
    }
    this.grant()
  }

  private grant(): void {
    const limit = this.last + this.pace.free
    if (this.closed || limit <= this.granted) return
    this.granted = limit
    this.capturing?.grant(limit, this.pace.slow)
  }
}
