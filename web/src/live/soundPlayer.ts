import { soundPackets } from '../../../src/browser/live.js'

const RATE = 48_000
/** The first of the sound waits this long, for the next pieces to come in time, s. */
const AHEAD_S = 0.08
/** Sound this far behind what comes is given up, or a slow way would gather delay. */
const BEHIND_S = 0.6

/** Whether this browser plays a tab's sound: not over plain `http://` from another machine. */
export const playsSound = (): boolean => typeof AudioDecoder !== 'undefined' && typeof AudioContext !== 'undefined'

/** The sound of a tab, piece by piece (BTN-2481, `docs/browser/live.md`). Made by a press: a browser plays nothing otherwise. */
export class SoundPlayer {
  private readonly context = new AudioContext({ sampleRate: RATE, latencyHint: 'interactive' })
  private decoder: AudioDecoder | undefined
  private closed = false
  private at = 0
  private n = 0

  constructor() {
    void this.context.resume().catch(() => {})
  }

  play(piece: Uint8Array): void {
    if (this.closed) return
    for (const data of soundPackets(piece)) {
      if (this.decoder === undefined || this.decoder.state === 'closed') this.decoder = this.begin()
      this.decoder.decode(new EncodedAudioChunk({ type: 'key', timestamp: this.n++ * 20_000, data }))
    }
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    if (this.decoder !== undefined && this.decoder.state !== 'closed') this.decoder.close()
    void this.context.close().catch(() => {})
  }

  /** A decoder that failed is closed by itself, and the next packet gets a new one. */
  private begin(): AudioDecoder {
    const decoder = new AudioDecoder({ output: (data) => this.queue(data), error: () => {} })
    decoder.configure({ codec: 'opus', sampleRate: RATE, numberOfChannels: 2 })
    return decoder
  }

  private queue(data: AudioData): void {
    try {
      if (this.closed) return
      const now = this.context.currentTime
      // It ran dry, or it fell behind: it begins anew.
      if (this.at < now || this.at > now + BEHIND_S) this.at = now + AHEAD_S
      const buffer = this.context.createBuffer(data.numberOfChannels, data.numberOfFrames, data.sampleRate)
      for (let channel = 0; channel < data.numberOfChannels; channel++) data.copyTo(buffer.getChannelData(channel), { planeIndex: channel, format: 'f32-planar' })
      const source = this.context.createBufferSource()
      source.buffer = buffer
      source.connect(this.context.destination)
      source.start(this.at)
      this.at += buffer.duration
    } finally {
      data.close()
    }
  }
}
