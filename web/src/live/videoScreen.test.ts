import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TabVideo } from '../../../src/browser/live.js'
import { VideoScreen } from './videoScreen.js'

const info = { width: 800, height: 600, scale: 1 }
const piece = (key: boolean, codec = 'avc1.42001f'): TabVideo => ({ info, key, codec, body: new Uint8Array([1]) })

/** The decoder of the test: what it was given, and what it says is up to the test. */
class Decoder {
  static made: Decoder[] = []
  state = 'configured'
  configured: string[] = []
  given: Array<{ type: string; timestamp: number }> = []
  constructor(private readonly to: { output: (frame: { timestamp: number; close(): void }) => void; error: (error: Error) => void }) {
    Decoder.made.push(this)
  }
  configure = ({ codec }: { codec: string }) => void this.configured.push(codec)
  decode = (chunk: { type: string; timestamp: number }) => void this.given.push(chunk)
  close = () => void (this.state = 'closed')
  shows = (at: number) => this.to.output({ timestamp: this.given[at]!.timestamp, close: () => {} })
  breaks = () => this.to.error(new Error('broken'))
}

describe('VideoScreen (BTN-2480)', () => {
  let drawn: number
  let screen: VideoScreen
  beforeEach(() => {
    vi.useFakeTimers()
    Decoder.made = []
    vi.stubGlobal('VideoDecoder', Decoder)
    vi.stubGlobal('EncodedVideoChunk', class { constructor(given: object) { Object.assign(this, given) } })
    drawn = 0
    screen = new VideoScreen(() => void drawn++)
  })
  afterEach(() => {
    screen.close()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })
  /** How each take ended, once it has. */
  const take = (...pieces: TabVideo[]) => {
    const ends: string[] = pieces.map(() => 'waits')
    pieces.forEach((each, at) => screen.take(each).then(() => (ends[at] = 'shown'), () => (ends[at] = 'lost')))
    return ends
  }
  const wait = (ms = 0) => vi.advanceTimersByTimeAsync(ms)

  it('says a piece is shown once its picture is drawn, and those before it with it', async () => {
    const ends = take(piece(true), piece(false), piece(false))
    const [decoder] = Decoder.made
    expect(decoder!.given.map(({ type }) => type)).toEqual(['key', 'delta', 'delta'])
    decoder!.shows(1)
    await wait()
    expect([ends, drawn]).toEqual([['shown', 'shown', 'waits'], 1])
  })

  it('does not hold the way for a decoder that keeps the last frame to itself', async () => {
    const ends = take(piece(true))
    await wait(100)
    expect([ends, drawn]).toEqual([['shown'], 0])
    Decoder.made[0]!.shows(0)
    expect(drawn).toBe(1)
  })

  it('takes another codec with the key piece that brings it', async () => {
    take(piece(true), piece(false), piece(true, 'avc1.420033'))
    expect(Decoder.made[0]!.configured).toEqual(['avc1.42001f', 'avc1.420033'])
  })

  it('tells of a loss once and goes on from the next key piece', async () => {
    const ends = take(piece(true), piece(false))
    Decoder.made[0]!.breaks()
    await wait()
    expect(ends).toEqual(['shown', 'lost'])
    expect(take(piece(false), piece(true))).toHaveLength(2)
    expect(Decoder.made).toHaveLength(2)
    expect(Decoder.made[1]!.given.map(({ type }) => type)).toEqual(['key'])
  })

  it.each([
    ['the loss came after the piece had counted as shown', async () => {
      take(piece(true))
      await wait(100)
      Decoder.made[0]!.breaks()
    }],
    ['it joined in the middle of the video', async () => {}],
  ])('asks for a key piece with the next one when %s', async (_, before) => {
    await before()
    const ends = take(piece(false), piece(false))
    await wait()
    expect(ends).toEqual(['lost', 'shown'])
  })
})
