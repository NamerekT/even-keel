import type { FrameInfo, TabVideo } from '../../../src/browser/live.js'

/** A decoder may hold a frame until the next one comes: after this it counts as shown, or the next would never be sent. */
const HELD_MS = 100
/** The largest page of the video: what decodes it decodes the smaller ones. */
const LARGEST = 'avc1.420033'

let able: Promise<boolean> | undefined

/** Whether this browser shows the video: not over plain `http://` from another machine, nor without H.264. */
export function showsVideo(): Promise<boolean> {
  able ??= typeof VideoDecoder === 'undefined' ? Promise.resolve(false) : VideoDecoder.isConfigSupported({ codec: LARGEST, optimizeForLatency: true }).then(({ supported }) => supported === true, () => false)
  return able
}

interface Shown {
  info: FrameInfo
  done: () => void
  lost: (error: unknown) => void
  late: ReturnType<typeof setTimeout>
  /** Told as shown, though the decoder still holds it. */
  told: boolean
}

/** The video of a tab, piece by piece (BTN-2480, `docs/browser/live.md`). */
export class VideoScreen {
  private decoder: VideoDecoder | undefined
  private codec = ''
  private n = 0
  /** The video is lost, and nobody was told. */
  private lost = true
  private readonly waiting = new Map<number, Shown>()

  /** `draw` has the frame only for the call. */
  constructor(private readonly draw: (frame: VideoFrame, info: FrameInfo) => void) {}

  /** Resolves once the piece is shown. Throws when the video is lost: what comes then is left out up to a key piece. */
  take({ info, key, codec, body }: TabVideo): Promise<void> {
    if (this.decoder === undefined) {
      if (!key) {
        const { lost } = this
        this.lost = false
        return lost ? Promise.reject(new Error('a piece of the video before its key one')) : Promise.resolve()
      }
      this.codec = ''
      this.decoder = new VideoDecoder({ output: (frame) => this.output(frame), error: (error) => this.lose(error) })
    }
    const at = ++this.n
    return new Promise((done, lost) => {
      const shown: Shown = {
        info,
        done,
        lost,
        told: false,
        late: setTimeout(() => {
          shown.told = true
          done()
        }, HELD_MS),
      }
      this.waiting.set(at, shown)
      try {
        if (codec !== this.codec) this.decoder!.configure({ codec: (this.codec = codec), optimizeForLatency: true })
        this.decoder!.decode(new EncodedVideoChunk({ type: key ? 'key' : 'delta', timestamp: at, data: body }))
      } catch (error) {
        this.lose(error)
      }
    })
  }

  close(): void {
    this.drop()
    this.settle(Infinity)
  }

  private output(frame: VideoFrame): void {
    const shown = this.waiting.get(frame.timestamp)
    try {
      if (shown !== undefined) this.draw(frame, shown.info)
    } finally {
      frame.close()
      this.settle(frame.timestamp)
    }
  }

  private settle(upTo: number): void {
    for (const [at, { done, late }] of this.waiting) {
      if (at > upTo) return
      clearTimeout(late)
      this.waiting.delete(at)
      done()
    }
  }

  private lose(error: unknown): void {
    this.drop()
    const last = [...this.waiting.values()].at(-1)
    // One call for a key piece, not one for each that is lost.
    this.lost = last === undefined || last.told
    last?.lost(error)
    this.settle(Infinity)
  }

  private drop(): void {
    const { decoder } = this
    this.decoder = undefined
    if (decoder !== undefined && decoder.state !== 'closed') decoder.close()
  }
}
