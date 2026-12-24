import { mkdtempSync, rmSync } from 'node:fs'
import type { ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Browser, type Frame, type Page } from 'playwright-core'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ALL_FREE, site, testEngine, type Site } from '../../../src/browser/engine.fixture.js'
import { Browsers, type Caller } from '../../../src/browser/host.js'
import type { TabChannel, TabInput } from '../../../src/browser/live.js'
import { TAB_ASSET, type MirrorBatch } from '../../../src/browser/mirror-shape.js'
import { securePage } from '../../../src/server-security.js'
import { buildMirrorFrame } from '../../mirror-frame.plugin.js'
import type { FromFrame } from './messages.js'
import { framePage, FRAME_SANDBOX, FRAME_SCRIPT } from './page.js'

const engine = testEngine()
const ONE: Caller = { project: 'p1', task: 'ABC-1' }

/** The page of the session; every script of it leaves a trace on `parent` or `document` where it runs. */
const RUNS = `document.documentElement.dataset.ran = 'yes'; try { if (top !== window) top.document.title = 'taken' } catch {}`
const PAGE = `<script>new EventSource('/run').onmessage = (e) => (0, eval)(e.data)</script><title>Shop</title><style>body{margin:0;height:3000px} button{display:block;width:90px;height:40px}</style>
<div id="room"></div><button id="one" onclick="fetch('/seen?one')">One</button><button id="two" onclick="fetch('/seen?two')">Two</button>
<input id="word"><input id="secret" type="password"><a id="link" href="javascript:${encodeURIComponent(RUNS)}">Link</a>
<script>if (window === top) document.body.dataset.script = 'the real one'; ${RUNS}</script><img src="/none.png" onerror="${RUNS.replaceAll('"', '&quot;')}">`

/** Keeps what the frame says for the test to read: a function given to the page by the driver would hold up every frame that runs no scripts. */
const LISTENER = `const said = []; let wake = () => {}
addEventListener('message', (e) => { said.push(e.data); wake() })
window.next = async (from) => { if (said.length <= from) await new Promise((resolve) => (wake = resolve)); return said.slice(from) }`
/** Even Keel's page of the test: the frame, what goes into it and what it says. */
const HOST = (origin: string) => `<!doctype html><title>Even Keel</title><script src="/listener.js"></script><body><iframe id="f" sandbox="${FRAME_SANDBOX}" src="${framePage(origin)}" style="width:800px;height:600px;border:0"></iframe>`

describe.skipIf(engine === undefined)('the frame of a mirrored tab', { timeout: 60_000 }, () => {
  let script: string
  let real: Site
  let hub: Site
  let browser: Browser
  let browsers: Browsers
  let dir: string
  let page: Page
  let channel: TabChannel
  let seen: string[]
  let drive: ServerResponse | undefined
  let assets: string[]
  let said: FromFrame[]
  /** The batches do not reach the frame, as over a slow line. */
  let hold: boolean
  let kept: MirrorBatch[]

  beforeAll(async () => {
    script = await buildMirrorFrame(null)
    real = await site({
      '/': PAGE,
      '/run': (_req, res) => void (drive = res.writeHead(200, { 'content-type': 'text/event-stream' })).flushHeaders(),
      '/seen': (req, res) => {
        seen.push(new URL(req.url!, real.origin).search.slice(1))
        res.end()
      },
    })
    hub = await site({
      '/': (_req, res) => {
        securePage(res)
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(HOST(hub.origin))
      },
      '/listener.js': (_req, res) => void res.writeHead(200, { 'content-type': 'text/javascript' }).end(LISTENER),
      [FRAME_SCRIPT]: (_req, res) => void res.writeHead(200, { 'content-type': 'text/javascript' }).end(script),
      [TAB_ASSET]: (req, res) => {
        assets.push(new URL(req.url!, hub.origin).searchParams.get('u')!)
        res.writeHead(404).end()
      },
    })
    browser = await chromium.launch({ executablePath: engine!, args: ['--no-sandbox'] })
  }, 60_000)
  afterAll(async () => {
    await browser?.close()
    await Promise.all([real?.close(), hub?.close()])
  })

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'even-keel-frame-'))
    seen = []
    assets = []
    said = []
    hold = false
    kept = []
    browsers = new Browsers({
      ...ALL_FREE, dir, env: () => process.env, live: () => new Set(['ABC-1']), log: () => {}, onChange: () => {},
      engine: { ready: async () => engine!, want: () => {}, problem: () => undefined, installed: () => engine, close: async () => {} },
    })
    await browsers.open(ONE, 'main', real.origin)

    page = await browser.newPage({ viewport: { width: 800, height: 600 } })
    let done = (_: number) => {}
    await page.goto(hub.origin)
    const listen = async () => {
      for (;;) {
        for (const message of (await page.evaluate(`next(${said.length})`)) as FromFrame[]) {
          said.push(message)
          if (message.t === 'done') done(message.n)
          if (message.t === 'input' || message.t === 'key') channel.input([message.input])
        }
      }
    }
    // Until the page closes.
    void listen().catch(() => {})
    await vi.waitFor(() => expect(said).toContainEqual({ t: 'ready' }), 15_000)
    let n = 0
    const post = (message: string) => page.evaluate(`document.querySelector('#f').contentWindow.postMessage(${message}, '*')`)
    await post(JSON.stringify({ t: 'open', assets: 'key', phone: false, mac: false }))
    const mirror = async (batch: MirrorBatch | null) => {
      if (hold) return void kept.push(batch!)
      const { body, ...head } = batch!
      const drawn = new Promise<number>((resolve) => (done = resolve))
      await post(`{ t: 'batch', n: ${++n}, head: ${JSON.stringify(head)}, body: Uint8Array.from(atob('${Buffer.from(body).toString('base64')}'), (c) => c.charCodeAt(0)) }`)
      await drawn
    }
    channel = await browsers.watch(ONE, 'main', { frame: async () => {}, mirror, files: () => {}, page: () => {}, place: () => {}, ended: () => {} }, { picture: false, mirror: true })
    await vi.waitFor(async () => expect(await inner().evaluate('document.title')).toBe('Shop'), 5_000)
  }, 40_000)
  afterEach(async () => {
    await page?.close()
    await browsers.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })

  const inner = (): Frame => page.mainFrame().childFrames()[0]!.childFrames()[0]!
  const run = (js: string) => void drive!.write(`data: ${js}\n\n`)
  const inputs = () => said.flatMap((each): TabInput[] => (each.t === 'input' ? [each.input] : []))

  it('shows the page and runs nothing of it: no script, no handler, no link of code', async () => {
    expect(await inner().locator('#one').innerText()).toBe('One')
    expect(await inner().locator('body').getAttribute('data-script')).toBe('the real one')
    // The trace came with the markup; a script that ran here would put it back.
    const ran = () => inner().evaluate('document.documentElement.dataset.ran ?? "no"')
    await inner().evaluate('delete document.documentElement.dataset.ran')
    await inner().evaluate(`document.querySelector('img').dispatchEvent(new Event('error')); document.querySelector('#link').click()`)
    await inner().evaluate(`{ const s = document.createElement('script'); s.textContent = ${JSON.stringify(RUNS)}; document.body.append(s) }`)
    await page.waitForTimeout(200)
    expect(await ran()).toBe('no')
    expect(await page.title()).toBe('Even Keel')
    // Its own picture is asked for only through Even Keel.
    expect(assets).toEqual([`${real.origin}/none.png`])
  })

  it('has no way to the page around it', async () => {
    const [frame] = page.mainFrame().childFrames()
    for (const of of [frame!, inner()]) {
      expect(await of.evaluate(`(() => { try { return top.document.title } catch (error) { return error.name } })()`)).toBe('SecurityError')
      expect(await of.evaluate(`(() => { try { return typeof localStorage } catch (error) { return error.name } })()`)).toBe('SecurityError')
    }
  })

  it('gives a press to the element the person saw, though the page has moved it meanwhile', async () => {
    const box = (await inner().locator('#two').boundingBox())!
    hold = true
    run(`document.querySelector('#room').style.height = '40px'`)
    await vi.waitFor(() => expect(kept).toHaveLength(1), 5_000)
    await page.mouse.click(box.x + 10, box.y + 10)
    await vi.waitFor(() => expect(seen).toEqual(['two']), 5_000)
    expect(inputs().find((each) => each.kind === 'mouse' && each.type === 'down')).toMatchObject({ on: { id: expect.any(Number) as number } })
  })

  it('puts what is typed into the page, and what the page types into the mirror', async () => {
    await inner().locator('#word').click()
    await page.keyboard.type('lamp')
    await vi.waitFor(async () => expect(await browsers.look(ONE, 'main', {})).toContain('"lamp"'), 5_000)
    run(`document.querySelector('#word').value = 'from the page'`)
    await vi.waitFor(async () => expect(await inner().locator('#word').inputValue()).toBe('from the page'), 10_000)
  })

  it('shows a password as dots of the same length, never itself', async () => {
    await inner().locator('#secret').click()
    await page.keyboard.type('hunter2')
    run(`document.querySelector('#room').textContent = 'told'`)
    await vi.waitFor(async () => expect(await inner().locator('#room').innerText()).toBe('told'), 5_000)
    expect(await inner().content()).not.toContain('hunter2')
  })

  it('scrolls here at once, and the page after it', async () => {
    await page.mouse.move(400, 300)
    await page.mouse.wheel(0, 700)
    await vi.waitFor(() => expect(inputs().filter((each) => each.kind === 'scroll').at(-1)).toMatchObject({ x: 0, y: 700 }), 5_000)
    expect(await inner().evaluate('scrollY')).toBe(700)
    expect(inputs().some((each) => each.kind === 'wheel')).toBe(false)
  })

  it('draws many words written anew in the turn of one change', async () => {
    run(`document.querySelector('#room').innerHTML = Array.from({ length: 600 }, (_, i) => '<i>w' + i + '</i> ').join('')`)
    await vi.waitFor(async () => expect(await inner().locator('#room i').count()).toBe(600), 5_000)
    expect(await inner().evaluate(`document.querySelector('#room').childNodes.length`)).toBe(1_200)
    run(`{ const s = document.createElement('style'); s.append('#one{color:', 'rgb(1, 2, 3)}'); document.head.append(s) }`)
    await vi.waitFor(async () => expect(await inner().evaluate(`getComputedStyle(document.querySelector('#one')).color`)).toBe('rgb(1, 2, 3)'), 5_000)
  })
})
