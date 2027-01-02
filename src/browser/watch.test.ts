import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from 'playwright-core'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ALL_FREE, launchEngine, site, testEngine, type Site } from './engine.fixture.js'
import { Browsers, IDLE_MS, type Caller } from './host.js'
import { pagePoint, type TabFrame, type TabInput, type TabSink } from './live.js'
import { shoot } from './shots.js'
import { HAND_MS, watchPage } from './watch.js'

const engine = testEngine()
const ONE: Caller = { project: 'p1', task: 'ABC-1' }
const TWO: Caller = { project: 'p1', task: 'ABC-2' }

const PAGE = `<title>Start</title><style>body{margin:0;height:3000px}#b{position:absolute;left:100px;top:100px;width:50px;height:50px}</style>
<button id="b">b</button><input id="i" style="position:absolute;left:300px;top:100px"><script>
// One report at a time: requests sent side by side may reach the server in another order.
let told = Promise.resolve()
const tell = (what) => { told = told.then(() => fetch('/seen', { method: 'POST', body: what })).catch(() => {}) }
for (const type of ['mousedown', 'mouseup', 'click']) addEventListener(type, (e) => tell(type + ' ' + e.clientX + ',' + e.clientY + ' ' + e.buttons))
for (const type of ['keydown', 'keyup']) addEventListener(type, (e) => tell(type + ' ' + e.key))
for (const type of ['touchstart', 'touchend', 'touchcancel']) addEventListener(type, (e) => tell(type + ' ' + e.touches.length))
addEventListener('resize', () => tell('size ' + innerWidth + 'x' + innerHeight))
document.querySelector('#i').addEventListener('input', (e) => tell('value ' + e.target.value))
addEventListener('scroll', () => tell('scroll'), { once: true })
</script>`
/** The middle of a small button of the zoomed pages, and a miss beside it is told too. */
const TARGET = 203
const zoomed = (zoom: number) => `<title>Zoom ${zoom}</title><style>html{zoom:${zoom}}body{margin:0;height:600px}i{position:absolute;left:200px;top:200px;width:6px;height:6px;background:red}</style><i></i><script>
addEventListener('click', (e) => fetch('/seen', { method: 'POST', body: (e.target.localName === 'i' ? 'hit' : 'miss') + ' ${zoom}' }))
</script>`
const MOVING = '<title>Moving</title><h1></h1><script>let n = 0; setInterval(() => (document.querySelector("h1").textContent = n++), 10)</script>'

// Opening `/moving` alone takes 3 s: it never comes to rest.
describe.skipIf(engine === undefined)('a watched tab', { timeout: 20_000 }, () => {
  let local: Site
  let dir: string
  let now: number
  let browsers: Browsers
  let seen: string[]

  beforeAll(async () => {
    local = await site({
      '/': PAGE,
      '/moving': MOVING,
      '/zoom-1': zoomed(1),
      '/zoom-1.5': zoomed(1.5),
      '/zoom-2': zoomed(2),
      '/seen': (req, res) => {
        let text = ''
        req.on('data', (chunk) => (text += String(chunk))).on('end', () => (seen.push(text), res.end()))
      },
    })
  })
  afterAll(() => local.close())
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'even-keel-watch-'))
    now = 1_000_000
    seen = []
    browsers = new Browsers({
      ...ALL_FREE,
      dir,
      env: () => process.env,
      live: () => new Set(['ABC-1', 'ABC-2']),
      log: () => {},
      onChange: () => {},
      now: () => now,
      engine: { ready: async () => engine!, want: () => {}, problem: () => undefined, installed: () => engine, close: async () => {} },
    })
  })
  afterEach(async () => {
    await browsers.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })

  /** A sink that takes a frame and holds the next one back until `next`. */
  const slow = () => {
    const frames: TabFrame[] = []
    const ended: string[] = []
    let let_: () => void = () => {}
    const sink: TabSink = {
      frame: (frame) => {
        frames.push(frame)
        return new Promise((resolve) => (let_ = resolve))
      },
      files: () => {},
      page: () => {},
      ended: (notice) => void ended.push(notice.code),
    }
    return { sink, frames, ended, next: () => let_() }
  }
  const fast = () => {
    const frames: TabFrame[] = []
    const ended: string[] = []
    const sink: TabSink = { frame: async (frame) => void frames.push(frame), files: () => {}, page: () => {}, ended: (notice) => void ended.push(notice.code) }
    return { sink, frames, ended }
  }
  const saw = (...what: string[]) => vi.waitFor(() => expect(seen).toEqual(expect.arrayContaining(what)), 5_000)

  it('shows a still page at once, with its size', async () => {
    await browsers.open(ONE, 'main', `${local.origin}/`)
    const { sink, frames } = fast()
    const channel = await browsers.watch(ONE, 'main', sink)
    await vi.waitFor(() => expect(frames.length).toBeGreaterThan(0), 5_000)
    expect(frames[0]!.info).toEqual({ width: 1280, height: 800, scale: 1 })
    expect([...frames[0]!.jpeg.subarray(0, 2)]).toEqual([0xff, 0xd8])
    channel.close()
  })

  it('gives the view the size of the page where the window has a frame of its own, as on macOS (BTN-2690)', async () => {
    const browser = await launchEngine(engine!)
    try {
      const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage()
      await page.goto(`${local.origin}/`)
      const cdp = await page.context().newCDPSession(page)
      // What a headless Chromium on macOS does: its library does not count the frame, and the view comes short by it.
      const short = (size: { width: number; height: number }) => cdp.send('Emulation.setVisibleSize', { width: size.width, height: size.height - 87 })
      const given = page.setViewportSize.bind(page)
      page.setViewportSize = async (size) => {
        await given(size)
        await short(size)
      }
      await short({ width: 1280, height: 800 })
      const { sink, frames } = fast()
      const channel = await watchPage(page, 'main', sink, () => {})
      await vi.waitFor(() => expect(frames.at(-1)?.info).toMatchObject({ width: 1280, height: 800 }), 5_000)
      channel.input([{ kind: 'size', width: 900, height: 700 }])
      await vi.waitFor(() => expect(frames.at(-1)!.info).toMatchObject({ width: 900, height: 700 }), 5_000)
      channel.close()
    } finally {
      await browser.close()
    }
  })

  it('keeps only the newest frame for a slow taker, and none without one', async () => {
    await browsers.open(ONE, 'main', `${local.origin}/moving`)
    const { sink, frames, next } = slow()
    const channel = await browsers.watch(ONE, 'main', sink)
    await vi.waitFor(() => expect(frames.length).toBe(1), 5_000)
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(frames.length).toBe(1)
    next()
    await vi.waitFor(() => expect(frames.length).toBe(2), 5_000)
    channel.close()
    next()
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(frames.length).toBe(2)
  })

  it('passes the mouse, the keys, the text, the wheel and the size on in their order', async () => {
    await browsers.open(ONE, 'main', `${local.origin}/`)
    const { sink, frames } = fast()
    const channel = await browsers.watch(ONE, 'main', sink)
    const press = (x: number, y: number): TabInput[] => [{ kind: 'mouse', type: 'move', x, y }, { kind: 'mouse', type: 'down', x, y, clicks: 1 }, { kind: 'mouse', type: 'up', x, y, clicks: 1 }]
    channel.input([
      ...press(320, 110),
      { kind: 'key', type: 'down', key: 'ж', code: 'Semicolon', keyCode: 186, text: 'ж' },
      { kind: 'key', type: 'up', key: 'ж', code: 'Semicolon', keyCode: 186 },
      { kind: 'text', text: 'ввод' },
      { kind: 'wheel', x: 600, y: 600, dx: 0, dy: 300 },
      { kind: 'size', width: 900, height: 700 },
    ])
    await saw('click 320,110 0', 'value ж', 'value жввод', 'scroll', 'size 900x700')
    expect(seen.filter((each) => !each.startsWith('scroll') && !each.startsWith('size'))).toEqual(['mousedown 320,110 1', 'mouseup 320,110 0', 'click 320,110 0', 'keydown ж', 'value ж', 'keyup ж', 'value жввод'])
    await vi.waitFor(() => expect(frames.at(-1)!.info).toMatchObject({ width: 900, height: 700 }), 5_000)
    channel.close()
  })

  it('presses exactly what the person sees, whatever the zoom of the page and the DPI of their screen', { timeout: 30_000 }, async () => {
    const zooms = [1, 1.5, 2]
    await browsers.open(ONE, 'main', `${local.origin}/zoom-1`)
    const { sink, frames } = fast()
    const channel = await browsers.watch(ONE, 'main', sink)
    await vi.waitFor(() => expect(frames.length).toBeGreaterThan(0), 5_000)
    for (const zoom of zooms) {
      if (zoom !== 1) await browsers.open(ONE, 'main', `${local.origin}/zoom-${zoom}`)
      for (const dpi of zooms) {
        // The same panel, 900 pixels of the screen wide, and a pointer that stands on whole pixels of the screen.
        const box = { left: 401 / dpi, top: 97 / dpi, width: 900 / dpi, height: 562 / dpi }
        const { info } = frames.at(-1)!
        const on = (at: number, start: number, shown: number, whole: number) => Math.round((start + (at * shown) / whole) * dpi) / dpi
        const [x, y] = [on(TARGET * zoom, box.left, box.width, info.width), on(TARGET * zoom, box.top, box.height, info.height)]
        const at = pagePoint(info, box, x, y)
        channel.input([{ kind: 'mouse', type: 'down', ...at, clicks: 1 }, { kind: 'mouse', type: 'up', ...at, clicks: 1 }])
        await vi.waitFor(() => expect(seen).toHaveLength(1), 1_000)
        expect([dpi, ...seen.splice(0)]).toEqual([dpi, `hit ${zoom}`])
      }
    }
    channel.close()
  })

  it('passes a touch on', async () => {
    await browsers.open(ONE, 'main', `${local.origin}/`)
    const channel = await browsers.watch(ONE, 'main', fast().sink)
    channel.input([{ kind: 'touch', type: 'start', points: [{ id: 0, x: 120, y: 120 }] }, { kind: 'touch', type: 'end', points: [] }])
    await saw('touchstart 1', 'touchend 0')
    channel.close()
  })

  it('lets go of the button, the key and the finger when the channel closes', async () => {
    await browsers.open(ONE, 'main', `${local.origin}/`)
    const channel = await browsers.watch(ONE, 'main', fast().sink)
    channel.input([{ kind: 'mouse', type: 'down', x: 500, y: 500, clicks: 1 }, { kind: 'key', type: 'down', key: 'Shift', code: 'ShiftLeft', keyCode: 16 }])
    await saw('mousedown 500,500 1', 'keydown Shift')
    channel.close()
    await saw('mouseup 500,500 0', 'keyup Shift')
  })

  it("does not show another session's tab", async () => {
    await browsers.open(ONE, 'main', `${local.origin}/`)
    await expect(browsers.watch(TWO, 'main', fast().sink)).rejects.toMatchObject({ notice: { code: 'browser.noTab' } })
  })

  it('is not closed for idleness while watched, and tells its end', async () => {
    await browsers.open(ONE, 'main', `${local.origin}/`)
    const { sink, ended } = fast()
    await browsers.watch(ONE, 'main', sink)
    now += IDLE_MS + 1
    await browsers.sweep()
    expect(await browsers.list(ONE)).toHaveLength(1)
    await browsers.closeTab(ONE, 'main')
    await vi.waitFor(() => expect(ended).toEqual(['browser.tabClosed']), 5_000)
  })

  it('never shows a picture taken of a part in the place of the page, and begins the stream anew after it', async () => {
    await browsers.open(ONE, 'main', `${local.origin}/`)
    const { sink, frames } = fast()
    const channel = await browsers.watch(ONE, 'main', sink)
    await vi.waitFor(() => expect(frames.length).toBeGreaterThan(0), 5_000)
    for (let shots = 0; shots < 3; shots++) {
      const before = frames.length
      await browsers.shot(ONE, 'main', { on: '#b' })
      // Of a page that stands still: Chromium itself may send nothing even of its next change.
      await vi.waitFor(() => expect(frames.length).toBeGreaterThan(before), 5_000)
    }
    channel.close()
    expect(new Set(frames.map(({ jpeg }) => jpeg.toString('base64'))).size).toBe(1)
  })

  it('goes on showing the page after it moves to another site', async () => {
    await browsers.open(ONE, 'main', `${local.origin}/`)
    const { sink, frames } = fast()
    const channel = await browsers.watch(ONE, 'main', sink)
    await vi.waitFor(() => expect(frames.length).toBeGreaterThan(0), 5_000)
    await browsers.open(ONE, 'main', `${local.origin.replace('127.0.0.1', 'localhost')}/moving`)
    const before = frames.length
    await vi.waitFor(() => expect(frames.length).toBeGreaterThan(before + 5), 5_000)
    channel.close()
  })
})

describe('the stream of a watched tab', () => {
  /** A page whose CDP session is the test's own. */
  const pageOf = (cdp: object) => ({ context: () => ({ newCDPSession: async () => cdp }), on: () => {}, off: () => {}, evaluate: async () => {}, viewportSize: () => ({ width: 1280, height: 800 }) }) as unknown as Page

  it('is asked for again while a navigation leaves no page to attach to (BTN-2690)', async () => {
    let asked = 0
    const send = async (method: string) => {
      if (method === 'Page.startScreencast' && ++asked < 3) throw new Error(`cdpSession.send: Protocol error (${method}): Not attached to an active page`)
      return {}
    }
    const channel = await watchPage(pageOf({ on: () => {}, send, detach: async () => {} }), 'main', { frame: async () => {}, ended: () => {} }, () => {})
    expect(asked).toBe(3)
    channel.close()
  })

  it('drops a frame taken before the stream began and sent only after', async () => {
    let cast: (event: unknown) => void = () => {}
    const cdp = { on: (_event: string, listener: typeof cast) => void (cast = listener), send: async () => ({}), detach: async () => {} }
    const taken: string[] = []
    const before = Date.now()
    const channel = await watchPage(pageOf(cdp), 'main', { frame: async ({ jpeg }) => void taken.push(jpeg.toString()), ended: () => {} }, () => {})
    const frame = (text: string, at: number) => cast({ data: Buffer.from(text).toString('base64'), sessionId: 1, metadata: { deviceWidth: 1280, deviceHeight: 800, pageScaleFactor: 1, timestamp: at / 1000 } })
    frame('old', before - 5)
    frame('new', Date.now() + 1)
    await vi.waitFor(() => expect(taken).toContain('new'))
    expect(taken).toEqual(['new'])
    channel.close()
  })

  it('drops a frame of a pictured part that comes between the stop of its stream and the next start (BTN-2807)', async () => {
    let cast: (event: unknown) => void = () => {}
    let late = () => {}
    let started = 0
    const send = async (method: string) => {
      // The page is given its size between the two.
      if (method === 'Emulation.setVisibleSize') late()
      if (method === 'Page.startScreencast') started++
      return {}
    }
    const page = pageOf({ on: (_event: string, listener: typeof cast) => void (cast = listener), send, detach: async () => {} })
    const taken: string[] = []
    const channel = await watchPage(page, 'main', { frame: async ({ jpeg }) => void taken.push(jpeg.toString()), ended: () => {} }, () => {})
    const frame = (text: string, at: number) => cast({ data: Buffer.from(text).toString('base64'), sessionId: 1, metadata: { deviceWidth: 1280, deviceHeight: 800, pageScaleFactor: 1, timestamp: at / 1000 } })
    await shoot(page, async () => {
      const at = Date.now()
      late = () => frame('part', at)
      await new Promise((resolve) => setTimeout(resolve, 5))
    })
    await vi.waitFor(() => expect(started).toBe(2))
    frame('page', Date.now() + 1)
    await vi.waitFor(() => expect(taken).toContain('page'))
    expect(taken).toEqual(['page'])
    channel.close()
  })

  it('keeps a mirrored page drawing while a hand is in it: a tab behind another takes a move only with a frame (BTN-2753)', async () => {
    vi.useFakeTimers()
    try {
      const asked: string[] = []
      const send = async (method: string) => {
        if (method.endsWith('Screencast')) asked.push(method)
        return { result: {} }
      }
      const channel = await watchPage(pageOf({ on: () => {}, off: () => {}, send, detach: async () => {} }), 'main', { frame: async () => {}, ended: () => {} }, () => {}, undefined, { cast: { picture: false, mirror: true } })
      channel.input([{ kind: 'check', look: {} as never }])
      await vi.advanceTimersByTimeAsync(0)
      expect(asked).toEqual([])

      channel.input([{ kind: 'mouse', type: 'move', x: 1, y: 1 }])
      await vi.advanceTimersByTimeAsync(HAND_MS - 1)
      channel.input([{ kind: 'wheel', x: 1, y: 1, dx: 0, dy: 40 }])
      await vi.advanceTimersByTimeAsync(HAND_MS - 1)
      expect(asked).toEqual(['Page.startScreencast'])

      await vi.advanceTimersByTimeAsync(1)
      expect(asked).toEqual(['Page.startScreencast', 'Page.stopScreencast'])
      channel.close()
    } finally {
      vi.useRealTimers()
    }
  })
})
