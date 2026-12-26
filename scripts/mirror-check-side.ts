/**
 * The two sides of `scripts/mirror-check.ts`: one real tab of the session's browser, and its mirror in the very frame a
 * person gets, in a browser of its own. The person's hands go through the mirror and its channel into the tab.
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, type BrowserContext, type Frame, type Page } from 'playwright-core'
import { ALL_FREE, launchEngine, site, testEngine } from '../src/browser/engine.fixture.js'
import { settleOsPassword } from '../src/browser/local-state.js'
import { Browsers, type Caller } from '../src/browser/host.js'
import { VIEWPORT } from '../src/browser/launch.js'
import type { TabChannel } from '../src/browser/live.js'
import { TAB_ASSET } from '../src/browser/mirror-shape.js'
import { securePage } from '../src/server-security.js'
import { tabRoute, type TabRoutes } from '../src/server-tab.js'
import { buildMirrorFrame } from '../web/mirror-frame.plugin.js'
import type { FromFrame } from '../web/src/mirror/messages.js'
import { FRAME_SANDBOX, FRAME_SCRIPT, framePage } from '../web/src/mirror/page.js'
import type { Diff, Look } from './mirror-check-compare.js'
import { FACTS, SCROLLED, stateOf, targetsOf, type Facts, type Target } from './mirror-check-facts.js'

const ONE: Caller = { project: 'mirror-check', task: 'ABC-1' }
const TAB = 'main'
/** The page has settled when nothing of it came for this long, and is looked at anyway after the longest wait. */
const STILL_MS = 400
const LONGEST_MS = 4_000

/** The driver's own functions would hold up the frame: what it says is kept for the script to ask. */
const LISTENER = `const said = []; let wake = () => {}
addEventListener('message', (e) => { said.push(e.data); wake() })
window.next = async (from) => { if (said.length <= from) await new Promise((resolve) => (wake = resolve)); return said.slice(from) }
window.pass = (message, bytes, name) => document.querySelector('#f').contentWindow.postMessage({ ...message, [name]: Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0)) }, '*')`
const HOST = (origin: string) => `<!doctype html><title>Even Keel</title><style>body{margin:0}</style><script src="/listener.js"></script><body><iframe id="f" sandbox="${FRAME_SANDBOX}" src="${framePage(origin)}" style="display:block;width:${VIEWPORT.width}px;height:${VIEWPORT.height}px;border:0"></iframe>`

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export class Sides {
  /** The mirror gave up: Even Keel would have shown the picture. */
  gaveUp = false
  /** The frame's check of the mirror is held until this is done, as on its way over a slow line. */
  onTheWay: (() => Promise<void>) | undefined
  /** A batch is on its way to the frame this long, ms: with no line between them the next one comes before anything is painted. */
  delay = 0
  private batchAt = 0
  private n = 0

  private constructor(
    private readonly browsers: Browsers,
    readonly host: Page,
    private readonly context: () => BrowserContext,
    private readonly closeAll: () => Promise<void>,
  ) {}

  static async start(dir: string, log: (line: string) => void = () => {}): Promise<Sides> {
    const engine = testEngine()
    if (engine === undefined) throw new Error('no Chromium: npx playwright-core install chromium --no-shell')
    const script = await buildMirrorFrame(null)
    let channel: TabChannel | undefined
    let context: BrowserContext | undefined
    const tabs = { watches: { asset: async (_: string, url: string) => channel?.asset?.(url) } } as unknown as TabRoutes
    const hub = await site({
      '/': (_req, res) => {
        securePage(res)
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(HOST(hub.origin))
      },
      '/listener.js': (_req, res) => void res.writeHead(200, { 'content-type': 'text/javascript' }).end(LISTENER),
      [FRAME_SCRIPT]: (_req, res) => void res.writeHead(200, { 'content-type': 'text/javascript' }).end(script),
      [TAB_ASSET]: (req, res) => void tabRoute({ tabs, hub: { alongside: () => () => {} } }, req, res, new URL(req.url!, hub.origin), undefined),
    })
    mkdirSync(dir, { recursive: true })
    settleOsPassword(join(dir, 'profile'))
    const browsers = new Browsers({
      ...ALL_FREE,
      dir,
      env: () => process.env,
      live: () => new Set([ONE.task!]),
      log,
      onChange: () => {},
      engine: { ready: async () => engine, want: () => {}, problem: () => undefined, installed: () => engine, close: async () => {} },
      // As `Launcher` does it, for the real page to be asked beside its mirror.
      context: async (_, downloadsPath) => (context = await chromium.launchPersistentContext(join(dir, 'profile'), { executablePath: engine, headless: true, chromiumSandbox: false, acceptDownloads: true, downloadsPath, viewport: VIEWPORT })),
    })
    // With the scroll bars a person's browser on a computer draws.
    const browser = await launchEngine(engine, { ignoreDefaultArgs: ['--hide-scrollbars'] })
    const host = await browser.newPage({ viewport: VIEWPORT })
    const sides = new Sides(browsers, host, () => context!, async () => {
      channel?.close()
      await browser.close()
      await browsers.close()
      await hub.close()
    })
    try {
      await browsers.open(ONE, TAB, 'about:blank').catch(() => browsers.openFor({ ...ONE, name: TAB }, null))
      await sides.join(hub.origin, (next) => (channel = next))
    } catch (error) {
      await sides.close()
      throw error
    }
    return sides
  }

  private async join(origin: string, onChannel: (channel: TabChannel) => void): Promise<void> {
    const { host } = this
    let channel: TabChannel | undefined
    let ready = () => {}
    const isReady = new Promise<void>((resolve) => (ready = resolve))
    const drawn = new Map<number, (message: Extract<FromFrame, { t: 'done' }>) => void>()
    await host.goto(origin)
    const listen = async () => {
      for (let from = 0; ; ) {
        const said = (await host.evaluate(`next(${from})`)) as FromFrame[]
        from += said.length
        for (const message of said) {
          if (message.t === 'ready') ready()
          if (message.t === 'done') drawn.get(message.n)?.(message)
          if (message.t === 'input' && message.input.kind === 'check') await this.onTheWay?.()
          if (message.t === 'input' || message.t === 'key') channel?.input([message.input])
        }
      }
    }
    // Until the browser closes.
    void listen().catch(() => {})
    await isReady
    await host.evaluate(`document.querySelector('#f').contentWindow.postMessage({ t: 'open', assets: 'key', phone: false, mac: false }, '*')`)
    const pass = async (message: Record<string, unknown>, bytes: Uint8Array, name: string) => {
      const n = ++this.n
      await wait(this.delay)
      const done = new Promise<{ failed?: true }>((resolve) => drawn.set(n, resolve))
      await host.evaluate(`pass(${JSON.stringify({ ...message, n })}, '${Buffer.from(bytes).toString('base64')}', '${name}')`)
      if ((await done).failed === true) this.gaveUp = true
      drawn.delete(n)
    }
    channel = await this.browsers.watch(ONE, TAB, {
      frame: ({ info, jpeg }) => pass({ t: 'parts', info }, jpeg, 'jpeg'),
      mirror: async (batch) => {
        this.batchAt = Date.now()
        if (batch === null) return void (this.gaveUp = true)
        const { body, ...head } = batch
        await pass({ t: 'batch', head }, body, 'body')
        this.batchAt = Date.now()
      },
      files: () => {},
      page: () => {},
      place: () => {},
      ended: () => {},
    }, { picture: false, mirror: true })
    onChannel(channel)
  }

  close(): Promise<void> {
    return this.closeAll()
  }

  /** The real page: the one the tab holds, not the blank one the browser started with. */
  get page(): Page {
    return this.context().pages().at(-1)!
  }

  /** The frame of our own script: it holds the mirrored page and can be asked for all of it. */
  get frame(): Frame {
    return this.host.mainFrame().childFrames()[0]!
  }

  async open(url: string): Promise<void> {
    this.gaveUp = false
    await this.browsers.open(ONE, TAB, url)
    await this.settled()
  }

  async settled(): Promise<void> {
    const until = Date.now() + LONGEST_MS
    const began = Date.now()
    do await wait(100)
    while (Date.now() < until && (Date.now() - this.batchAt < STILL_MS || Date.now() - began < STILL_MS))
  }

  async look(): Promise<Look | undefined> {
    const [page, mirror] = (await Promise.all([this.page.evaluate(FACTS), this.frame.evaluate(FACTS)])) as [Facts | null, Facts | null]
    return page === null || mirror === null ? undefined : { page, mirror }
  }

  targets(): Promise<Target[]> {
    return this.frame.evaluate(targetsOf(this.page.url())).then((found) => (found as Target[] | null) ?? [])
  }

  scrolled(): Promise<Target[]> {
    return this.frame.evaluate(SCROLLED).then((found) => (found as Target[] | null) ?? [])
  }

  /** Whether the page has more below. */
  scrolls(): Promise<boolean> {
    return this.page.evaluate('scrollY + innerHeight < document.documentElement.scrollHeight - 2') as Promise<boolean>
  }

  /** Says of a difference why the side that does not show the element does not. */
  async explained(diff: Diff): Promise<Diff> {
    const { kind, id } = diff
    if (id <= 0) return diff
    if (kind === 'lost' || (kind === 'layer' && diff.mirror === 'not open')) return { ...diff, mirror: (await this.frame.evaluate(stateOf(id))) as string }
    if (kind === 'extra') return { ...diff, page: (await this.page.evaluate(stateOf(id))) as string }
    return diff
  }

  /** Both sides beside each other, the page on the left, with the differences framed. */
  async shot(diffs: readonly Diff[], path: string): Promise<void> {
    const taken = [await this.page.screenshot(), await this.host.screenshot()].map((each) => each.toString('base64'))
    const marks = diffs.map(({ box, kind }) => `<i style="left:${box.x}px;top:${box.y}px;width:${box.w}px;height:${box.h}px"><b>${kind}</b></i>`).join('')
    const sheet = await this.host.context().browser()!.newPage()
    try {
      await sheet.setViewportSize({ width: VIEWPORT.width * 2 + 20, height: VIEWPORT.height })
      await sheet.setContent(`<style>body{margin:0;display:flex;gap:20px;background:#d0f}div{position:relative;width:${VIEWPORT.width}px;height:${VIEWPORT.height}px;overflow:hidden}i{position:absolute;box-sizing:border-box;border:3px solid red}b{background:red;color:#fff;font:14px sans-serif}</style>${taken.map((each) => `<div><img src="data:image/png;base64,${each}">${marks}</div>`).join('')}`)
      await sheet.screenshot({ path })
    } finally {
      await sheet.close()
    }
  }
}
