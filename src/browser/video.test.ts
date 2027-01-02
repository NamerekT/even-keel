import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser, Page } from 'playwright-core'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { Capture } from './capture.js'
import { ALL_FREE, launchEngine, site, testEngine, type Site } from './engine.fixture.js'
import { Browsers, type Caller } from './host.js'
import { soundPackets, type PageState, type TabFrame, type TabSink, type TabVideo } from './live.js'
import { PICTURE, type Cast } from './mirror-shape.js'

const engine = testEngine()
const ONE: Caller = { project: 'p1', task: 'ABC-1' }
const PAGE = `<title>Video</title><style>body{margin:0;height:4000px;background:rgb(200,0,0)}</style><button id="b" onclick="document.body.style.background='rgb(0,0,200)'">b</button><i id="i" style="position:absolute;top:300px;height:20px;width:20px">i</i>`
const MOVING = '<title>Moving</title><h1></h1><script>let n = 0; setInterval(() => (document.querySelector("h1").textContent = n++), 10)</script>'
const FILM: Cast = { picture: true, mirror: false, video: { density: 2, alone: true } }

/** Answers a press right behind the frame that the wake of the video brings. */
const LATE = '<title>Late</title><style>body{margin:0;height:4000px;background:rgb(200,0,0)}</style><button onclick="setTimeout(() => (document.body.style.background = \'rgb(0,0,200)\'), 15)">b</button>'

const CORNERS = '<title>Corners</title><style>body{margin:0}i{position:fixed;width:40px;height:40px;background:rgb(200,0,0)}</style><i style="left:0;top:0"></i><i style="right:0;bottom:0"></i>'

const NOISY = `<title>Noisy</title><button style="position:fixed;left:0;top:0;width:100px;height:100px" onclick="const audio = new AudioContext(); const tone = audio.createOscillator(); tone.connect(audio.destination); tone.start()">play</button>`

/** The loudest sample a viewer's browser makes of the packets. */
async function loudness(viewer: Page, packets: Uint8Array[]): Promise<number> {
  return viewer.evaluate(async (given) => {
    let most = 0
    const decoder = new AudioDecoder({
      output: (data) => {
        const samples = new Float32Array(data.numberOfFrames)
        data.copyTo(samples, { planeIndex: 0, format: 'f32-planar' })
        for (const sample of samples) most = Math.max(most, Math.abs(sample))
        data.close()
      },
      error: (error) => { throw error },
    })
    decoder.configure({ codec: 'opus', sampleRate: 48000, numberOfChannels: 2 })
    for (const [at, body] of given.entries()) decoder.decode(new EncodedAudioChunk({ type: 'key', timestamp: at * 20_000, data: Uint8Array.from(atob(body), (each) => each.charCodeAt(0)) }))
    await decoder.flush()
    return most
  }, packets.map((body) => Buffer.from(body).toString('base64')))
}

/** What a viewer's browser makes of the pieces:the size of the last picture and the colour of its middle, or `inset` pixels from its top left (from its bottom right, if negative). */
async function seen(viewer: Page, pieces: TabVideo[], inset = 0): Promise<{ size: number[]; colour: string }> {
  return viewer.evaluate(async ([given, inset]) => {
    let last: VideoFrame | undefined
    const decoder = new VideoDecoder({ output: (frame) => (last?.close(), (last = frame)), error: (error) => { throw error } })
    let codec = ''
    for (const [at, { key, codec: next, body }] of given.entries()) {
      if (next !== codec) decoder.configure({ codec: (codec = next), optimizeForLatency: true })
      decoder.decode(new EncodedVideoChunk({ type: key ? 'key' : 'delta', timestamp: at, data: Uint8Array.from(atob(body), (each) => each.charCodeAt(0)) }))
    }
    await decoder.flush()
    const canvas = new OffscreenCanvas(1, 1)
    const context = canvas.getContext('2d')!
    const from = (side: number) => (inset === 0 ? side / 2 : inset > 0 ? inset : side + inset)
    context.drawImage(last!, from(last!.displayWidth), from(last!.displayHeight), 1, 1, 0, 0, 1, 1)
    const [red, , blue] = context.getImageData(0, 0, 1, 1).data
    return { size: [last!.displayWidth, last!.displayHeight], colour: red! > 150 && blue! < 60 ? 'red' : blue! > 150 && red! < 60 ? 'blue' : `${red},${blue}` }
  }, [pieces.map(({ key, codec, body }) => ({ key, codec, body: Buffer.from(body).toString('base64') })), inset] as const)
}

describe.skipIf(engine === undefined)('a tab as video (BTN-2480)', { timeout: 60_000 }, () => {
  let local: Site
  let other: Browser
  let viewer: Page
  let dir: string
  let browsers: Browsers
  let failures: string[]

  beforeAll(async () => {
    local = await site({ '/': PAGE, '/late': LATE, '/moving': MOVING, '/corners': CORNERS, '/noisy': NOISY })
    other = await launchEngine(engine!)
    viewer = await other.newPage()
    await viewer.goto(`${local.origin}/`)
  }, 60_000)
  afterAll(() => Promise.all([local.close(), other.close()]))
  beforeEach(() => {
    failures = []
    dir = mkdtempSync(join(tmpdir(), 'even-keel-video-'))
    browsers = new Browsers({
      ...ALL_FREE,
      dir,
      env: () => process.env,
      live: () => new Set(['ABC-1']),
      log: (line) => void (line.includes('video failed') && failures.push(line)),
      onChange: () => {},
      engine: { ready: async () => engine!, want: () => {}, problem: () => undefined, installed: () => engine, close: async () => {} },
    })
  })
  afterEach(async () => {
    expect(failures).toEqual([])
    await browsers.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })

  const watch = async (path: string, over: Partial<TabSink> = {}, cast = FILM) => {
    await browsers.open(ONE, 'main', `${local.origin}${path}`)
    const pieces: TabVideo[] = []
    const frames: TabFrame[] = []
    const over_: string[] = []
    const sink: TabSink = {
      frame: async (frame) => void frames.push(frame),
      video: async (piece) => void (piece === null ? over_.push('over') : pieces.push(piece)),
      files: () => {}, page: () => {}, place: () => {}, ended: () => {}, ...over,
    }
    const channel = await browsers.watch(ONE, 'main', sink, cast)
    return { channel, pieces, frames, over: over_ }
  }
  const quiet = async (pieces: unknown[]) => {
    for (let before = -1; before !== pieces.length; ) {
      before = pieces.length
      await new Promise((resolve) => setTimeout(resolve, 900))
    }
  }
  /** A capture's first piece may be black, or show black beside the page: under load the right one comes after a lull. */
  const wholeToItsEdges = (pieces: TabVideo[], size: number[]) =>
    vi.waitFor(async () => {
      await quiet(pieces)
      const last = pieces.slice(pieces.findLastIndex(({ key }) => key))
      const whole = { size, colour: 'red' }
      expect([await seen(viewer, last, 30), await seen(viewer, last, -30)]).toEqual([whole, whole])
    }, 10_000)
  /** A press wakes the video before the page has drawn its answer: a new piece, and a lull after it, may still be of the page before. */
  const turnsBlue = async (pieces: TabVideo[]) => {
    const colour = async () => (await seen(viewer, pieces.slice(pieces.findLastIndex(({ key }) => key)))).colour
    await vi.waitFor(async () => expect(await colour()).toBe('blue'), 10_000)
    await quiet(pieces)
    expect(await colour()).toBe('blue')
  }

  it('begins with a key piece at the density of the viewer, sharp once the page stands still', async () => {
    const { channel, pieces, over } = await watch('/')
    await vi.waitFor(() => expect(pieces.length).toBeGreaterThan(0), 10_000)
    await quiet(pieces)
    expect(over).toEqual([])
    expect(pieces[0]).toMatchObject({ key: true, info: { width: 1280, height: 800, scale: 1 } })
    expect(await seen(viewer, pieces)).toEqual({ size: [2560, 1600], colour: 'red' })
    channel.close()
  })

  it('sends nothing of a still page, wakes at its first change, and gives a newcomer the page whole', async () => {
    const { channel, pieces, frames } = await watch('/')
    await vi.waitFor(() => expect(pieces.length).toBeGreaterThan(0), 10_000)
    await quiet(pieces)
    const pictures = frames.length
    channel.input([{ kind: 'mouse', type: 'down', x: 8, y: 8, clicks: 1 }, { kind: 'mouse', type: 'up', x: 8, y: 8, clicks: 1 }])
    await turnsBlue(pieces)
    const at = pieces.length
    channel.key!()
    await vi.waitFor(() => expect(pieces[at]?.key).toBe(true), 5_000)
    expect((await seen(viewer, pieces.slice(at))).colour).toBe('blue')
    expect(frames.length).toBe(pictures)
    channel.close()
  })

  it('is awake once a hand is in the tab, before the page changes', async () => {
    const { channel, pieces } = await watch('/')
    await vi.waitFor(() => expect(pieces.length).toBeGreaterThan(0), 10_000)
    await quiet(pieces)
    const before = pieces.length
    channel.input([{ kind: 'mouse', type: 'move', x: 200, y: 200 }])
    await vi.waitFor(() => expect(pieces.length).toBeGreaterThan(before), 5_000)
    channel.close()
  })

  it('keeps a change drawn right after the frame of the wake (BTN-2869)', async () => {
    // The two frames come close enough not every time.
    for (let time = 0; time < 4; time++) {
      const { channel, pieces } = await watch('/late')
      await vi.waitFor(() => expect(pieces.length).toBeGreaterThan(0), 10_000)
      await quiet(pieces)
      channel.input([{ kind: 'mouse', type: 'down', x: 8, y: 8, clicks: 1 }, { kind: 'mouse', type: 'up', x: 8, y: 8, clicks: 1 }])
      await turnsBlue(pieces)
      channel.close()
    }
  })

  it('takes the new size of the page, and goes on after a picture of a part', async () => {
    const { channel, pieces } = await watch('/')
    await vi.waitFor(() => expect(pieces.length).toBeGreaterThan(0), 10_000)
    channel.input([{ kind: 'size', width: 701, height: 900 }])
    await vi.waitFor(() => expect(pieces.at(-1)!.info).toMatchObject({ width: 701, height: 900 }), 10_000)
    await quiet(pieces)
    expect(await seen(viewer, pieces.slice(pieces.findLastIndex(({ key }) => key)))).toEqual({ size: [1402, 1800], colour: 'red' })
    await browsers.shot(ONE, 'main', { on: '#i' })
    channel.input([{ kind: 'mouse', type: 'down', x: 8, y: 8, clicks: 1 }, { kind: 'mouse', type: 'up', x: 8, y: 8, clicks: 1 }])
    await turnsBlue(pieces)
    channel.close()
  })

  it('shows the whole page to its edges at a size the page had before the video', async () => {
    const size = { kind: 'size', width: 954, height: 828 } as const
    const pictures = await watch('/corners', {}, { picture: true, mirror: false })
    pictures.channel.input([size])
    await vi.waitFor(() => expect(pictures.frames.at(-1)?.info).toMatchObject({ width: 954, height: 828 }), 10_000)
    pictures.channel.close()
    const { channel, pieces } = await watch('/corners')
    channel.input([size])
    await vi.waitFor(() => expect(pieces.length).toBeGreaterThan(0), 10_000)
    await wholeToItsEdges(pieces, [1908, 1656])
    channel.close()
  })

  it('gets the page back to its edges when Chromium lays it out at another size after the capture began', async () => {
    const start = vi.spyOn(Capture.prototype, 'start')
    const { channel, pieces } = await watch('/corners')
    await vi.waitFor(() => expect(pieces.length).toBeGreaterThan(0), 10_000)
    const [page] = start.mock.calls[0]!
    start.mockRestore()
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Emulation.setVisibleSize', { width: 900, height: 900 })
    await quiet(pieces)
    await wholeToItsEdges(pieces, [2560, 1600])
    channel.close()
  })

  it('tells that the tab sounds, and gives the sound to who wants it, without the video and beside it (BTN-2481)', async () => {
    const states: PageState[] = []
    const packets: Uint8Array[] = []
    const { channel, pieces } = await watch('/noisy', { page: (state) => void states.push(state), sound: (body) => void packets.push(...soundPackets(body)) }, PICTURE)
    expect(states.some(({ audible }) => audible === true)).toBe(false)
    channel.input([{ kind: 'mouse', type: 'down', x: 8, y: 8, clicks: 1 }, { kind: 'mouse', type: 'up', x: 8, y: 8, clicks: 1 }])
    await vi.waitFor(() => expect(states.at(-1)?.audible).toBe(true), 10_000)
    expect(packets).toEqual([])

    channel.cast!({ ...PICTURE, sound: true })
    await vi.waitFor(() => expect(packets.length).toBeGreaterThan(20), 10_000)
    expect(await loudness(viewer, packets)).toBeGreaterThan(0.1)

    channel.cast!({ ...FILM, sound: true })
    await vi.waitFor(() => expect(pieces.length).toBeGreaterThan(0), 10_000)
    const beside = packets.length
    await vi.waitFor(() => expect(packets.length).toBeGreaterThan(beside + 20), 10_000)

    channel.cast!(FILM)
    await new Promise((resolve) => setTimeout(resolve, 1_000))
    const after = packets.length
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(packets.length).toBe(after)
    channel.close()
  })

  it('makes no more pieces than the way takes', async () => {
    let on = 0
    let most = 0
    const taken: TabVideo[] = []
    const { channel } = await watch('/moving', {
      video: async (piece) => {
        if (piece === null) return
        taken.push(piece)
        most = Math.max(most, ++on)
        await new Promise((resolve) => setTimeout(resolve, 400 * on))
        on--
      },
    })
    await new Promise((resolve) => setTimeout(resolve, 5_000))
    expect(taken.length).toBeGreaterThan(3)
    expect(most).toBeLessThanOrEqual(4)
    channel.close()
  })
})
