import { mkdtempSync, rmSync } from 'node:fs'
import type { ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { type Browser, type Frame, type Locator, type Page } from 'playwright-core'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ALL_FREE, launchEngine, site, testEngine, type Site } from '../../../src/browser/engine.fixture.js'
import { Browsers, type Caller } from '../../../src/browser/host.js'
import type { PageState, TabChannel, TabFrame, TabInput } from '../../../src/browser/live.js'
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

/** A page whose field has the focus as soon as it is there. */
const FOCUSED = '<title>Focused</title><input id="first"><script>document.querySelector("#first").focus()</script>'

/** Components that take their styles into the list they have, as Stencil does, one of them while the page is still read. */
const COMPONENTS = `<script>new EventSource('/run').onmessage = (e) => (0, eval)(e.data)
const sheet = (css) => { const made = new CSSStyleSheet(); made.replaceSync(css); return made }
const rooted = (id, html = '<p>words</p>') => { const at = document.getElementById(id); at.attachShadow({ mode: 'open' }).innerHTML = html; return at.shadowRoot }</script>
<title>Components</title><div id="early"></div><div id="late"></div><div id="room"></div><script>rooted('early').adoptedStyleSheets.push(sheet('p{color:rgb(1, 2, 3)}')); rooted('late')</script>`

/** Components hidden until defined: \`my-late\` by nobody yet, \`my-own\` by the frame alone. */
const HIDING = '<style>:not(:defined){display:none}</style>'
const DEFINED = `<!doctype html><script>new EventSource('/run').onmessage = (e) => (0, eval)(e.data)</script><title>Defined</title>${HIDING}
<my-late>late</my-late><div id="host"></div><script>document.querySelector('#host').attachShadow({ mode: 'open' }).innerHTML = '${HIDING}<my-late>shaded</my-late>'</script>
<iframe srcdoc="${HIDING}<my-late>framed</my-late><my-own>own</my-own><script>customElements.define('my-own', class extends HTMLElement {})</script>"></iframe>`

/** A page that stands scrolled, with a scrolled block in it, before anything is recorded; on its own or in a frame. */
const SCROLLED = `<script>if (window === top) new EventSource('/run').onmessage = (e) => (0, eval)(e.data)</script><title>Scrolled</title>
<style>body{margin:0;height:5000px} #box{width:200px;height:100px;overflow:auto} #box p{height:900px}</style><div id="box"><p></p></div>
<script>document.querySelector('#box').scrollTop = 60; scrollTo(0, 500)</script>`
const FRAMED = (of: string) => `<!doctype html><script>new EventSource('/run').onmessage = (e) => (0, eval)(e.data)</script><title>Framed</title>
<style>body{margin:0}</style><iframe src="${of}" style="width:700px;height:500px;border:0"></iframe>`
/** A doctype the browser draws by in quirks mode. */
const OLD = '<!DOCTYPE HTML PUBLIC "-//W3C//DTD HTML 4.01 Transitional//EN">'

/** Pictures far below the view, which the page does not ask for yet. */
const LAZY = `<!doctype html><title>Lazy</title><style>body{margin:0;width:600px} div{height:9000px}</style><div></div>${[
  'width="200" height="120"', 'style="width:200px;height:120px"', 'width="200" height="100" style="width:100%;height:auto"', 'style="width:200px"', '',
].map((size) => `<p><img loading="lazy" alt="a lighthouse" src="/late.png" ${size}></p>`).join('')}<picture><source srcset="/late.png" width="300" height="90"><img loading="lazy" alt="a lighthouse" width="50" height="50"></picture>`

/** Boxes that keep room for a scroll bar, and a text field with no width of its own. */
const ROOMS = `<!doctype html><script>new EventSource('/run').onmessage = (e) => (0, eval)(e.data)</script><title>Rooms</title>
<style>html{scrollbar-gutter:stable} body{margin:0} div{width:300px;height:50px} .kept{overflow:auto;scrollbar-gutter:stable;padding:0 5%} p{margin:0}</style>
<p id="line">a line</p><p id="pinned" style="position:fixed;left:0;right:0;top:90px">pinned</p><div class="kept"><p id="boxed">in a box</p></div>
<div class="kept" style="box-sizing:border-box;scrollbar-gutter:stable both-edges"><p id="both">in a box</p></div><div style="overflow-y:scroll"><p id="plain">in a box</p></div>
<div id="host"></div><textarea id="text"></textarea><textarea id="wide" style="width:200px"></textarea><div id="room"></div>
<script>document.querySelector('#host').attachShadow({ mode: 'open' }).innerHTML = '<textarea></textarea><style>div{overflow:auto;scrollbar-gutter:stable}</style><div><p>in a box</p></div>'</script>`

/** Keeps what the frame says for the test to read: a function given to the page by the driver would hold up every frame that runs no scripts. */
const LISTENER = `const said = []; let wake = () => {}
addEventListener('message', (e) => { said.push(e.data.t === 'drop' ? { ...e.data, files: e.data.files.map((each) => [each.name, each.size]) } : e.data); wake() })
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
  let logged: string[]
  let states: PageState[]
  let said: FromFrame[]
  /** The check the frame sends is held until this is done, as on its way over a slow line. */
  let onTheWay: (() => Promise<void>) | undefined
  /** The batches do not reach the frame, as over a slow line. */
  let hold: boolean
  let kept: MirrorBatch[]
  /** Gives the frame a batch and waits until it is drawn. */
  let draw: (batch: MirrorBatch) => Promise<void>

  beforeAll(async () => {
    script = await buildMirrorFrame(null)
    real = await site({
      '/': PAGE,
      '/focused': FOCUSED,
      '/components': COMPONENTS,
      '/defined': DEFINED,
      '/lazy': LAZY,
      // A file field on top at seven points of the grid's first row, at y 20: more than the 1% that is noise.
      '/files': '<title>Files</title><body style="margin:0"><input type="file" style="display:block;margin:8px 0 0 8px">',
      '/rooms': ROOMS,
      // Of another site for the page that frames it; a press on it takes the keyboard to its field.
      '/foreign': `<title>Foreign</title><body style="margin:0"><input id="field"><script>for (const type of ['click', 'keydown', 'wheel', 'touchstart']) addEventListener(type, () => fetch('/seen?' + type))
addEventListener('mouseup', () => field.focus())
addEventListener('load', () => fetch('/seen?loaded'))</script>`,
      '/form': (_req, res) =>
        void res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<title>Form</title><style>body{margin:0} input,label,iframe{position:absolute;left:20px;margin:0;padding:0;border:0}</style>
<input id="mail" type="email" style="top:20px;width:150px;height:30px"><label for="mail" style="top:60px;width:150px;height:30px">Mail</label>
<iframe src="${real.origin}/inner-form" style="left:200px;top:0;width:90px;height:60px"></iframe>
<script>mail.addEventListener('focus', () => fetch('/seen?focused')); mail.addEventListener('input', () => fetch('/seen?typed=' + mail.value))</script>`),
      '/inner-form': '<body style="margin:0"><input inputmode="tel" style="margin:10px 0 0;width:80px;height:20px">',
      '/scrolled': `<!doctype html>${SCROLLED}`,
      '/scrolled-quirks': SCROLLED,
      // Its scroll is over before it has loaded, so that only the snapshot of it tells the place.
      '/scrolled-late': (_req, res) => {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).write(SCROLLED)
        setTimeout(() => res.end(), 200)
      },
      '/framed': FRAMED('/scrolled'),
      '/framed-quirks': FRAMED('/scrolled-quirks'),
      '/scrolled-old': `${OLD}${SCROLLED}`,
      '/framed-old': FRAMED('/scrolled-old'),
      // With the namespace of XHTML, by which the library picks another doctype of its own.
      '/scrolled-xmlns': `<html xmlns="http://www.w3.org/1999/xhtml">${SCROLLED}`,
      // The script holds the recorder back until the frame's document is there, still loading.
      '/slow-framed': `${FRAMED('/slow')}<script src="/held.js"></script>`,
      '/held.js': (_req, res) => void setTimeout(() => res.writeHead(200, { 'content-type': 'text/javascript' }).end(), 1_000),
      // Longer than the recorder waits for a frame to load: it takes the document while there is nothing in it.
      '/slow': (_req, res) => {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).write('<!doctype html>')
        setTimeout(() => res.end('<p>first</p>'), 8_000)
      },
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
    // With the scroll bars a person's browser on a computer draws.
    browser = await launchEngine(engine!, { ignoreDefaultArgs: ['--hide-scrollbars'] })
  }, 60_000)
  afterAll(async () => {
    await browser?.close()
    await Promise.all([real?.close(), hub?.close()])
  })

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'even-keel-frame-'))
    seen = []
    assets = []
    logged = []
    states = []
    said = []
    hold = false
    kept = []
    onTheWay = undefined
    browsers = new Browsers({
      ...ALL_FREE, dir, env: () => process.env, live: () => new Set(['ABC-1']), log: (line) => void logged.push(line), onChange: () => {},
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
          if (message.t === 'input' && message.input.kind === 'check') await onTheWay?.()
          if (message.t === 'input' || message.t === 'key') channel.input([message.input])
        }
      }
    }
    // Until the page closes.
    void listen().catch(() => {})
    await vi.waitFor(() => expect(said).toContainEqual({ t: 'ready' }), 15_000)
    let n = 0
    const post = (message: string) => page.evaluate(`document.querySelector('#f').contentWindow.postMessage(${message}, '*')`)
    let parts = 0
    const frame = async ({ info, jpeg }: TabFrame) => {
      if (info.boxes) await post(`{ t: 'parts', n: ${--parts}, info: ${JSON.stringify(info)}, jpeg: Uint8Array.from(atob('${Buffer.from(jpeg).toString('base64')}'), (c) => c.charCodeAt(0)) }`)
    }
    await post(JSON.stringify({ t: 'open', assets: 'key', phone: false, mac: false }))
    draw = async ({ body, ...head }) => {
      const drawn = new Promise<number>((resolve) => (done = resolve))
      await post(`{ t: 'batch', n: ${++n}, head: ${JSON.stringify(head)}, body: Uint8Array.from(atob('${Buffer.from(body).toString('base64')}'), (c) => c.charCodeAt(0)) }`)
      await drawn
    }
    const mirror = async (batch: MirrorBatch | null) => (hold ? void kept.push(batch!) : draw(batch!))
    channel = await browsers.watch(ONE, 'main', { frame, mirror, files: () => {}, page: (state) => void states.push(state), place: () => {}, ended: () => {} }, { picture: false, mirror: true })
    await vi.waitFor(async () => expect(await inner().evaluate('document.title')).toBe('Shop'), 5_000)
  }, 40_000)
  afterEach(async () => {
    await page?.close()
    await browsers.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })

  const inner = (): Frame => page.mainFrame().childFrames()[0]!.childFrames()[0]!
  const run = (js: string) => void drive!.write(`data: ${js}\n\n`)
  /** The real page goes to another one that is driven: a script sent before its own stream has come would be lost. */
  const opens = async (path: string) => {
    const before = drive
    run(`location.href = '${path}'`)
    await vi.waitFor(() => expect(drive).not.toBe(before), 10_000)
  }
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

  it('keeps a link as the page wrote it, and gives the whole address to the menu of the right button', async () => {
    run(`document.body.insertAdjacentHTML('beforeend', '<a id="next" href="/next">Next</a>')`)
    const href = () => inner().evaluate(`document.querySelector('#next')?.getAttribute('href')`)
    /** What the menu of the right button reads. */
    const offered = () => inner().evaluate(`{ const a = document.querySelector('#next'); a.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, composed: true })); a.getAttribute('href') }`)
    await vi.waitFor(async () => expect(await href()).toBe('/next'), 5_000)
    expect(await offered()).toBe(`${real.origin}/next`)
    await vi.waitFor(async () => expect(await href()).toBe('/next'), 5_000)

    run(`document.querySelector('#next').setAttribute('href', '#top')`)
    await vi.waitFor(async () => expect(await href()).toBe('#top'), 5_000)
    expect(await offered()).toBe(`${real.origin}/#top`)
  })

  it('takes a file dragged over it and dropped, in a frame of the page and beside the page too, refuses a dragged link and leaves a dragged text alone', async () => {
    run(`document.querySelector('#room').innerHTML = '<iframe srcdoc="<p>deep</p>"></iframe>'`)
    await vi.waitFor(async () => expect(await inner().evaluate(`document.querySelector('iframe')?.contentDocument?.querySelector('p')?.textContent`)).toBe('deep'), 5_000)
    /** Whether a drag over each place is taken over; the effect of a made one cannot be read. */
    const told = (of: Frame, places: string[], kind: 'file' | 'link' | 'text') =>
      of.evaluate(`[${places.join()}].flatMap((at) => ['dragover', 'drop'].map((type) => {
        const data = new DataTransfer()
        if ('${kind}' !== 'text') data.items.add(new File(['x'], 'a.txt'))
        if ('${kind}' !== 'file') data.setData('${kind}' === 'link' ? 'text/uri-list' : 'text/plain', 'x')
        return !at.dispatchEvent(new DragEvent(type, { bubbles: true, composed: true, cancelable: true, dataTransfer: data }))
      }))`)
    const places = [`document.querySelector('#one')`, 'document.documentElement', `document.querySelector('iframe').contentDocument.querySelector('p')`]
    const drops = () => said.filter((each) => each.t === 'drop')
    const over = () => inputs().filter((each) => each.kind === 'drag')
    expect(await told(inner(), places, 'link')).toEqual(Array(6).fill(true))
    expect(await told(inner(), places, 'text')).toEqual(Array(6).fill(false))
    expect(await told(inner(), places, 'file')).toEqual(Array(6).fill(true))
    expect(await told(page.mainFrame().childFrames()[0]!, ['document.body'], 'file')).toEqual(Array(2).fill(true))
    await vi.waitFor(() => expect(drops()).toHaveLength(4), 5_000)
    // Neither the link nor the text was told of: only the files.
    expect(over()).toHaveLength(4)
    expect(over()[0]).toMatchObject({ type: 'over', types: [''], on: expect.anything() })
    expect(drops()[0]).toMatchObject({ files: [['a.txt', 1]], at: { on: expect.anything() } })

    // Gone out of the frame without a drop: nothing else tells the page of it.
    await inner().evaluate(`{ const data = new DataTransfer(); data.items.add(new File(['x'], 'a.txt'))
      document.body.dispatchEvent(new DragEvent('dragleave', { bubbles: true, composed: true, dataTransfer: data })) }`)
    await vi.waitFor(() => expect(over().at(-1)).toEqual({ kind: 'drag', type: 'leave' }), 5_000)
  })

  it('takes a file over a frame of another site, drawn empty, as over its element', async () => {
    run(`document.querySelector('#room').innerHTML = '<iframe src="${real.origin.replace('127.0.0.1', 'localhost')}/files"></iframe>'`)
    await vi.waitFor(async () => expect(await inner().evaluate(`document.querySelector('iframe[data-foreign]') !== null`)).toBe(true), 5_000)
    // The empty document in its place is what a pointer meets there; left alone, the browser would open the file.
    const taken = await inner().evaluate(`['dragover', 'drop'].map((type) => {
      const data = new DataTransfer()
      data.items.add(new File(['x'], 'a.txt'))
      const at = document.querySelector('iframe[data-foreign]').contentDocument.body
      return !at.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }))
    })`)
    expect(taken).toEqual([true, true])
    await vi.waitFor(() => expect(said.filter((each) => each.t === 'drop')).toHaveLength(1), 5_000)
    expect(said.find((each) => each.t === 'drop')).toMatchObject({ at: { on: expect.anything() } })

    // One in a shadow root is not among the document's frames.
    run(`{ const host = document.createElement('div'); document.querySelector('#room').replaceChildren(host); host.attachShadow({ mode: 'open' }).innerHTML = '<iframe src="${real.origin.replace('127.0.0.1', 'localhost')}/files"></iframe>' }`)
    await vi.waitFor(async () => expect(await inner().evaluate(`document.querySelector('#room > div')?.shadowRoot?.querySelector('iframe')?.contentDocument?.body != null`)).toBe(true), 5_000)
    await vi.waitFor(async () => expect(await inner().evaluate(`{
      const data = new DataTransfer(); data.items.add(new File(['x'], 'a.txt'))
      const at = document.querySelector('#room > div').shadowRoot.querySelector('iframe').contentDocument.body
      !at.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: data }))
    }`)).toBe(true), 5_000)
  })

  it('takes a press, a key, the wheel and a finger over a frame of another site to the page, as over its element', async () => {
    const framed = `<iframe src="${real.origin.replace('127.0.0.1', 'localhost')}/foreign" style="width:300px;height:150px;border:5px solid"></iframe>`
    const over = () => inner().locator('iframe[style*="300px"]')
    /** What the page of the other site has felt since the last asking; one of each is enough. */
    const felt = async (...types: string[]) => {
      await vi.waitFor(() => expect(seen).toEqual(expect.arrayContaining(types)), 5_000)
      seen.length = 0
    }
    const presses = () => inputs().filter((each) => each.kind === 'mouse' && each.type === 'down')
    const press = async () => {
      const box = (await over().boundingBox())!
      await page.mouse.click(box.x + 40, box.y + 30)
    }

    // A wheel over a frame with nothing to scroll would turn the page under it.
    run(`document.body.style.cssText = 'height:auto;overflow:hidden'; document.querySelector('#room').innerHTML = '${framed}'`)
    await vi.waitFor(async () => expect(await inner().evaluate(`document.querySelector('iframe[data-foreign]') !== null`)).toBe(true), 5_000)
    await felt('loaded')
    await press()
    await felt('click')
    expect(presses()[0]).toMatchObject({ on: { id: expect.any(Number) } })
    // The field inside has the keyboard now.
    await page.keyboard.press('a')
    await felt('keydown')
    await page.mouse.wheel(0, 100)
    await felt('wheel')
    // Each is told once, though the frame is wired again and again.
    run(`document.querySelector('#room').append(document.createElement('hr'))`)
    await vi.waitFor(async () => expect(await inner().evaluate(`document.querySelector('#room > hr') !== null`)).toBe(true), 5_000)
    await press()
    await felt('click')
    expect(presses()).toHaveLength(2)

    // One in a shadow root is not among the document's frames.
    run(`{ const host = document.createElement('div'); document.querySelector('#room').replaceChildren(host); host.attachShadow({ mode: 'open' }).innerHTML = '${framed}' }`)
    await vi.waitFor(async () => expect(await inner().evaluate(`document.querySelector('#room > div')?.shadowRoot?.querySelector('iframe')?.contentDocument?.body != null`)).toBe(true), 5_000)
    await felt('loaded')
    await press()
    await felt('click')
    await page.mouse.wheel(0, 100)
    await felt('wheel')
    expect(presses()).toHaveLength(3)
    // A finger last: the mouse right after one is the browser's own echo of it.
    await inner().evaluate(`{ const at = document.querySelector('#room > div').shadowRoot.querySelector('iframe').contentDocument.body
      const finger = new Touch({ identifier: 1, target: at, clientX: 40, clientY: 30 })
      at.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, cancelable: true, touches: [finger], changedTouches: [finger] }))
      at.dispatchEvent(new TouchEvent('touchend', { bubbles: true, cancelable: true, touches: [], changedTouches: [finger] })) }`)
    await felt('touchstart')
  })

  it("brings up a phone's keyboard for a field in a frame of another site, and types into it (BTN-2819)", async () => {
    await page.evaluate(`document.querySelector('#f').contentWindow.postMessage({ t: 'open', assets: 'key', phone: true, mac: false }, '*')`)
    run(`document.querySelector('#room').innerHTML = '<iframe src="${real.origin.replace('127.0.0.1', 'localhost')}/form" style="width:300px;height:150px;border:5px solid"></iframe>'`)
    await vi.waitFor(async () => expect(await inner().evaluate(`document.querySelector('iframe[data-foreign]') !== null`)).toBe(true), 5_000)
    const mirror = () => page.mainFrame().childFrames()[0]!
    const keyboard = () => mirror().evaluate(`[document.activeElement.className, document.activeElement.inputMode].join()`)
    const tap = (x: number, y: number) =>
      inner().evaluate(`{ const at = document.querySelector('iframe[data-foreign]').contentDocument.body
        const finger = new Touch({ identifier: 1, target: at, clientX: ${x}, clientY: ${y} })
        at.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, cancelable: true, touches: [finger], changedTouches: [finger] }))
        at.dispatchEvent(new TouchEvent('touchend', { bubbles: true, cancelable: true, touches: [], changedTouches: [finger] })) }`)
    // A field of the page itself had the focus: the page tells where it went.
    run(`document.querySelector('#word').focus()`)
    // Where the fields stand comes with a picture of the frame, a moment after its markup.
    await vi.waitFor(async () => {
      await tap(40, 30)
      expect(await keyboard()).toBe('catcher,email')
    }, 5_000)
    // The page says its focus is in the frame now, and the mirror does not take the keyboard into it.
    await vi.waitFor(() => expect(seen).toContain('focused'), 5_000)
    run(`document.querySelector('#room').append(document.createElement('hr'))`)
    await page.waitForTimeout(800)
    expect(await keyboard()).toBe('catcher,email')
    await page.keyboard.type('ab')
    await vi.waitFor(() => expect(seen).toContain('typed=ab'), 5_000)

    await tap(40, 120)
    expect(await keyboard()).not.toContain('catcher')
    // A label gives its field the keyboard too.
    await tap(40, 70)
    expect(await keyboard()).toBe('catcher,email')
    // A field of a frame of yet another site inside it.
    await vi.waitFor(async () => {
      await tap(210, 20)
      expect(await keyboard()).toBe('catcher,tel')
    }, 5_000)
  })

  it('keeps the room of a picture the page has not loaded yet', async () => {
    run(`location.href = '/lazy'`)
    await vi.waitFor(async () => expect(await inner().evaluate('document.title')).toBe('Lazy'), 10_000)
    const sizes = () => inner().evaluate(`[...document.images].map((each) => each.offsetWidth + '×' + each.offsetHeight)`)
    await vi.waitFor(async () => expect(await sizes()).toEqual(['200×120', '200×120', '600×300', '200×0', '0×0', '300×90']), 5_000)
    expect(assets).not.toContain(`${real.origin}/late.png`)
  })

  it('keeps the room the page keeps for a scroll bar, and the width of a text field', async () => {
    await opens('/rooms')
    await vi.waitFor(async () => expect(await inner().evaluate('document.title')).toBe('Rooms'), 10_000)
    const widths = () => inner().evaluate(`Object.fromEntries([...document.querySelectorAll('[id]'), ...document.querySelector('#host').shadowRoot.querySelectorAll('p, textarea')].map((each) => [each.id || 'shaded ' + each.localName, each.getBoundingClientRect().width]))`)
    const pageWidths = { line: 1265, pinned: 1265, boxed: 285, plain: 300, wide: 206, 'shaded p': 285 }
    await vi.waitFor(async () => expect(await widths()).toMatchObject(pageWidths), 5_000)
    const { text: field, 'shaded textarea': shaded } = await widths() as Record<string, number>
    expect(shaded).toBe(field)

    run(`document.documentElement.style.scrollbarGutter = 'auto'; document.querySelector('#text').cols = 40; document.querySelector('#room').append(document.querySelector('#boxed').parentElement)`)
    await vi.waitFor(async () => expect(await widths()).toMatchObject({ line: 1280, pinned: 1280, boxed: 285, 'shaded p': 285 }), 5_000)
    // Its new width comes by the size observer, a batch after the markup that is enough for the rest.
    await vi.waitFor(async () => expect((await widths() as Record<string, number>).text).toBeGreaterThan(field! + 50), 5_000)
  })

  it('follows a new width of the root scroll bar', async () => {
    await opens('/rooms')
    await vi.waitFor(async () => expect(await inner().evaluate('document.title')).toBe('Rooms'), 10_000)
    const line = () => inner().evaluate(`document.querySelector('#line').getBoundingClientRect().width`)
    await vi.waitFor(async () => expect(await line()).toBe(1265), 5_000)

    // No sheet changes here: with one the browser would build the bar anew by itself. The real page is made to lay out
    // without its bar, which on macOS it may keep as first built; the thin one is 10 px wide, 11 there.
    run(`{ const root = document.documentElement; root.style.scrollbarWidth = 'thin'; root.style.overflow = 'hidden'; void root.offsetWidth; root.style.overflow = ''; fetch('/seen?' + document.querySelector('#line').getBoundingClientRect().width) }`)
    await vi.waitFor(() => expect(Number(seen.at(-1))).toBeGreaterThan(1265), 5_000)
    await vi.waitFor(async () => expect(await line()).toBe(Number(seen.at(-1))), 5_000)
  })

  it('never draws a box without its room for a scroll bar: in the whole document, replaced, moved or named by a late style', async () => {
    /** The widths of what keeps a room, after each batch the mirror has drawn. */
    const drawnWidths: Record<string, number>[] = []
    const plain = draw
    draw = async (batch) => {
      await plain(batch)
      drawnWidths.push((await inner().evaluate(`Object.fromEntries([...document.querySelectorAll('#boxed, #both, #late'), ...(document.querySelector('#host')?.shadowRoot?.querySelectorAll('p') ?? [])].map((each) => [each.id || 'shaded', each.getBoundingClientRect().width]))`)) as Record<string, number>)
    }
    const pageWidths = { boxed: 285, both: 143.5, shaded: 285, late: 285 }
    const seenWrong = () => drawnWidths.flatMap((each) => Object.entries(each).filter(([name, width]) => width !== pageWidths[name as keyof typeof pageWidths]))
    const told = async (js: string, text: string) => {
      run(`${js}; document.querySelector('#room').textContent = '${text}'`)
      await vi.waitFor(async () => expect(await inner().locator('#room').textContent()).toBe(text), 10_000)
    }

    await opens('/rooms')
    await vi.waitFor(async () => expect(await inner().evaluate('document.title')).toBe('Rooms'), 10_000)
    await told('', 'whole')
    await told(`for (const id of ['boxed', 'both']) { const box = document.getElementById(id).parentElement; box.outerHTML = box.outerHTML } { const host = document.querySelector('#host').shadowRoot; const box = host.querySelector('div'); box.outerHTML = box.outerHTML }`, 'replaced')
    await told(`document.body.append(document.querySelector('#boxed').parentElement)`, 'moved')
    await joined()
    await told('', 'joined')

    run(`location.href = '/'`)
    await vi.waitFor(async () => expect(await inner().evaluate('document.title')).toBe('Shop'), 10_000)
    await told(`document.head.insertAdjacentHTML('beforeend', '<style>.kept{width:300px;height:50px;overflow:auto;scrollbar-gutter:stable} .kept p{margin:0}</style>'); document.body.insertAdjacentHTML('beforeend', '<div class="kept"><p id="late">late</p></div>')`, 'named')

    await vi.waitFor(() => expect(drawnWidths.at(-1)?.late).toBeDefined(), 5_000)
    expect(drawnWidths.some((each) => each.both !== undefined)).toBe(true)
    expect(seenWrong()).toEqual([])
  })

  describe('checks itself after a press', () => {
    const differed = () => logged.filter((line) => /mirror (differs|still differs)|redraw helped/.test(line))
    const checks = () => inputs().filter((each) => each.kind === 'check')
    /** A block large enough to be told of, and a press beside it. */
    const press = async () => {
      run(`document.querySelector('#one').style.cssText = 'width:600px;height:300px'`)
      await vi.waitFor(async () => expect((await inner().locator('#one').boundingBox())!.width).toBe(600), 5_000)
      await page.mouse.click(700, 500)
    }
    const hide = () => inner().evaluate(`document.querySelector('#one').style.visibility = 'hidden'`)

    it('finds nothing in a page drawn as it is', async () => {
      await press()
      await vi.waitFor(() => expect(checks()).toHaveLength(1), 10_000)
      // The machine's two looks.
      await page.waitForTimeout(1_500)
      expect(differed()).toEqual([])
      expect(states.at(-1)?.inexact).toBeUndefined()
    })

    it("takes a file field the mirror draws between two rows of the grid for no difference (BTN-2749)", async () => {
      run(`location.href = '/files'`)
      await vi.waitFor(async () => expect(await inner().evaluate('document.title')).toBe('Files'), 10_000)
      // As after other fonts wrapped a line above it: from y 24 to 45, between the rows at 20 and 60.
      await inner().evaluate(`document.querySelector('input').style.marginTop = '24px'`)
      await page.mouse.click(700, 500)
      await vi.waitFor(() => expect(checks()).toHaveLength(1), 10_000)
      // The machine's two looks.
      await page.waitForTimeout(1_500)
      expect(differed()).toEqual([])
    })

    it('takes a page scrolled while the check was on its way for no difference', async () => {
      run(`document.body.insertAdjacentHTML('beforeend', '<div style="margin-top:700px;width:600px;height:300px">below</div>')`)
      onTheWay = async () => {
        run(`scrollTo(0, 800); fetch('/seen?' + scrollY)`)
        await vi.waitFor(() => expect(seen).toContain('800'), 5_000)
      }
      await press()
      await vi.waitFor(() => expect(checks()).toHaveLength(1), 10_000)
      await page.waitForTimeout(1_500)
      expect(differed()).toEqual([])
    })

    it('draws the page anew when an element is lost, and says nothing more when that helped', async () => {
      await press()
      await hide()
      await vi.waitFor(() => expect(differed()).toHaveLength(2), 15_000)
      expect(differed()[0]).toContain(`differs at ${real.origin}/: button on top at`)
      expect(differed()[1]).toContain('the redraw helped')
      expect(states.at(-1)?.inexact).toBeUndefined()
    })

    it('says the mirror is inexact when drawing anew does not help', async () => {
      const plain = draw
      draw = async (batch) => {
        await plain(batch)
        if (batch.full) await hide()
      }
      await press()
      await hide()
      await vi.waitFor(() => expect(states.at(-1)?.inexact).toBe(`${real.origin}/`), 15_000)
      expect(differed().at(-1)).toContain('still differs after a redraw')
    })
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

  it("tells of Even Keel's own keys instead of giving them to the page (BTN-2701)", async () => {
    await page.evaluate(`document.querySelector('#f').contentWindow.postMessage({ t: 'own', keys: ['Alt+E'] }, '*')`)
    await inner().locator('#word').click()
    await page.keyboard.press('Alt+e')
    await page.keyboard.press('x')
    await vi.waitFor(() => expect(said).toContainEqual({ t: 'own', combo: 'Alt+E' }), 5_000)
    await vi.waitFor(() => expect(inputs().some((each) => each.kind === 'key' && each.code === 'KeyX')).toBe(true), 5_000)
    expect(said.some((each) => (each.t === 'key' || each.t === 'input') && each.input.kind === 'key' && each.input.code === 'KeyE')).toBe(false)
  })

  const focused = () => inner().evaluate(`(() => {
    let at = document.activeElement
    while (at.shadowRoot?.activeElement || at.contentDocument?.activeElement) at = at.shadowRoot?.activeElement || at.contentDocument.activeElement
    return at.id || at.localName
  })()`)
  /** A press takes the focus here at once; what the page says of it is obeyed half a second later. */
  const pressed = async (at: Locator) => {
    await at.click()
    await page.waitForTimeout(1_000)
    return focused()
  }
  /** The person goes over to a chat beside the mirror. */
  const chat = () => page.evaluate(`{ const chat = document.createElement('textarea'); chat.id = 'chat'; document.body.prepend(chat); chat.focus() }`)
  const chatHas = async () => {
    await page.waitForTimeout(1_000)
    expect(await page.evaluate('document.activeElement.id')).toBe('chat')
  }
  /** The page is told whole again, as for one more viewer. */
  const joined = async () => {
    await inner().evaluate('document.documentElement.dataset.old = "yes"')
    channel.cast!({ picture: false, mirror: true, full: true })
    await vi.waitFor(async () => expect(await inner().evaluate('document.documentElement?.dataset.old === undefined && document.body !== null')).toBe(true), 5_000)
  }

  it('keeps the focus in a field that had it before the page was recorded', async () => {
    run(`location.href = '/focused'`)
    await vi.waitFor(async () => expect(await inner().evaluate('document.title')).toBe('Focused'), 10_000)
    expect(await pressed(inner().locator('#first'))).toBe('first')
  })

  it('keeps the focus and the caret when another viewer joins', async () => {
    await inner().locator('#word').click()
    await page.keyboard.type('lamp')
    await page.keyboard.press('ArrowLeft')
    await page.waitForTimeout(1_000)
    await joined()
    await vi.waitFor(async () => expect(await focused()).toBe('word'), 5_000)
    await vi.waitFor(async () => expect(await inner().evaluate(`document.querySelector('#word').selectionStart`)).toBe(3), 5_000)
    expect(await pressed(inner().locator('#word'))).toBe('word')
  })

  it('keeps the focus in a shadow root, from one of its fields to another too', async () => {
    run(`document.querySelector('#room').attachShadow({ mode: 'open' }).innerHTML = '<input id="deep"><input id="deeper">'`)
    await inner().locator('#deep').waitFor()
    expect(await pressed(inner().locator('#deep'))).toBe('deep')
    expect(await pressed(inner().locator('#deeper'))).toBe('deeper')
    await joined()
    expect(await pressed(inner().locator('#deeper'))).toBe('deeper')
  })

  it('keeps the focus in a frame of the page, from one of its fields to another too', async () => {
    run(`{ const frame = document.createElement('iframe'); document.querySelector('#room').append(frame); frame.contentDocument.body.innerHTML = '<input id="in"><input id="further">' }`)
    const field = (id: string) => inner().frameLocator('#room iframe').locator(id)
    await field('#in').waitFor()
    expect(await pressed(field('#in'))).toBe('in')
    expect(await pressed(field('#further'))).toBe('further')
    await joined()
    await field('#further').waitFor()
    await vi.waitFor(async () => expect(await focused()).toBe('further'), 5_000)
    expect(await pressed(field('#further'))).toBe('further')
  })

  /** A page told by the test itself, its iframe still without a document. */
  const told = async () => {
    hold = true
    const tell = (full: boolean, events: object[]) =>
      draw({ doc: 'told', full, width: 800, height: 600, dark: false, body: deflateSync(JSON.stringify(events.map((each) => ({ timestamp: Date.now(), ...each })))) })
    const element = (id: number, tagName: string, childNodes: object[] = [], attributes = {}) => ({ type: 2, id, tagName, attributes, childNodes })
    const page = [element(2, 'html', [element(3, 'head'), element(4, 'body', [element(5, 'iframe', [], { style: 'width:300px;height:100px' })])])]
    await tell(true, [
      { type: 4, data: { href: real.origin, width: 800, height: 600 } },
      { type: 2, data: { node: { type: 0, id: 1, childNodes: page }, initialOffset: { left: 0, top: 0 } } },
    ])
    /** The recorder's event of the iframe's document; `button` — the id of the one thing in it. */
    const attach = (id: number, button?: number) => {
      const childNodes = button === undefined ? [] : [element(id + 1, 'html', [element(id + 2, 'head'), element(id + 3, 'body', [element(button, 'button', [], { style: 'width:90px;height:40px' })])])]
      return tell(false, [{ type: 3, data: { source: 0, adds: [{ parentId: 5, nextId: null, node: { type: 0, id, childNodes } }], removes: [], texts: [], attributes: [], isAttachIframe: true } }])
    }
    /** The id of the element the page is told was pressed. */
    const press = async () => {
      const before = inputs().length
      await inner().frameLocator('iframe').locator('button').click({ timeout: 5_000 })
      const down = () => inputs().slice(before).find((each) => each.kind === 'mouse' && each.type === 'down')
      await vi.waitFor(() => expect(down()).toBeDefined(), 5_000)
      return down()
    }
    return { attach, press }
  }

  it('shows a frame that was recorded empty before its content came, and takes a press in it', async () => {
    const { attach, press } = await told()
    await attach(10)
    await attach(10, 20)
    expect(await press()).toMatchObject({ on: { id: 20 } })
  })

  it('takes a press in a frame that went on to another document', async () => {
    const { attach, press } = await told()
    await attach(10, 20)
    expect(await press()).toMatchObject({ on: { id: 20 } })
    await attach(30, 40)
    expect(await press()).toMatchObject({ on: { id: 40 } })
  })

  it('keeps the focus in a field the page adds and focuses at once', async () => {
    run(`document.querySelector('#room').innerHTML = '<input id="new">'; document.querySelector('#new').focus()`)
    await inner().locator('#new').waitFor()
    expect(await pressed(inner().locator('#new'))).toBe('new')
  })

  it('leaves the keyboard to the chat when the page is told whole again', async () => {
    await inner().locator('#word').click()
    await page.waitForTimeout(1_000)
    await chat()
    await joined()
    await page.waitForTimeout(1_000)
    expect(await page.evaluate('document.activeElement.id')).toBe('chat')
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

  describe('a page scrolled before it was recorded', () => {
    const VIEW = `(document.querySelector('iframe')?.contentWindow ?? window)`
    const at = () => inner().evaluate<number>(`${VIEW}.scrollY`)
    const box = () => inner().evaluate<number>(`${VIEW}.document.querySelector('#box').scrollTop`)
    /** Where the real page stands. */
    const really = async () => {
      const before = seen.length
      run(`fetch('/seen?' + ${VIEW}.scrollY)`)
      await vi.waitFor(() => expect(seen.length).toBeGreaterThan(before), 5_000)
      return Number(seen.at(-1))
    }
    const open = async (path: string) => {
      const before = drive
      run(`location.href = '${path}'`)
      await vi.waitFor(() => expect(drive).not.toBe(before), 10_000)
      await vi.waitFor(async () => expect(await at()).toBe(500), 10_000)
    }
    /** Turns the wheel and waits longer than the page's word is held off. */
    const turned = async (dy: number) => {
      await page.mouse.move(400, 300)
      await page.mouse.wheel(0, dy)
      await page.waitForTimeout(1_500)
      return [await at(), await really()]
    }

    it.each(['/scrolled', '/scrolled-quirks', '/scrolled-old', '/scrolled-xmlns', '/framed', '/framed-quirks', '/framed-old'])('opens where it stands and goes with the wheel, told whole again too: %s', async (path) => {
      await open(path)
      const mode = `${VIEW}.document.compatMode`
      const real = /quirks|old|xmlns/.test(path) ? 'BackCompat' : 'CSS1Compat'
      expect(await inner().evaluate(mode)).toBe(real)
      expect(await box()).toBe(60)
      expect(await turned(400)).toEqual([900, 900])
      expect(await turned(-100)).toEqual([800, 800])
      await joined()
      await vi.waitFor(async () => expect(await at()).toBe(800), 5_000)
      expect(await turned(400)).toEqual([1200, 1200])
      expect(await box()).toBe(60)
    })

    it('stands where it stood from the first it shows of a frame told whole again, its blocks too', async () => {
      await open('/framed')
      hold = true
      run(`window[Symbol.for('even-keel.mirror')].full(true)`)
      await vi.waitFor(() => expect(kept.some((batch) => batch.full)).toBe(true), 5_000)
      // The first batch alone: what the person sees before the next one has crossed the line.
      await draw(kept.find((batch) => batch.full)!)
      expect(await at()).toBe(500)
      expect(await box()).toBe(60)
    })

    it.each(['/scrolled-quirks', '/scrolled-late'])('goes with the wheel in a frame that went on to another document: %s', async (path) => {
      await open('/framed')
      expect(await turned(400)).toEqual([900, 900])
      run(`document.querySelector('iframe').src = '${path}'`)
      await vi.waitFor(async () => expect(await at()).toBe(500), 5_000)
      expect(await turned(300)).toEqual([800, 800])
      expect(await turned(-200)).toEqual([600, 600])
    })
  })

  describe('a long text field on a page that changes all the time', () => {
    const at = (of: 'field' | 'page' = 'field') => inner().evaluate<number>(of === 'field' ? `document.querySelector('#long').scrollTop` : 'scrollY')
    const asked = () => inputs().filter((each) => each.kind === 'scroll')
    /** The end of the field here; the page's own may be elsewhere, for it breaks the lines by other fonts. */
    const end = () => inner().evaluate<number>(`(() => { const { scrollHeight, clientHeight } = document.querySelector('#long'); return scrollHeight - clientHeight })()`)
    /** Longer than the page's word is held off after the person's own scroll. */
    const later = () => page.waitForTimeout(1_500)
    const over = async () => {
      const box = (await inner().locator('#long').boundingBox())!
      await page.mouse.move(box.x + 50, box.y + 50)
    }

    beforeEach(async () => {
      run(`document.querySelector('#room').innerHTML = '<textarea id="long" style="display:block;box-sizing:border-box;width:400px;height:200px;font:16px/20px monospace;padding:0;border:0"></textarea><p id="clock"></p>'; document.querySelector('#long').value = Array.from({ length: 40 }, (_, i) => 'line ' + i).join('\\n'); document.querySelector('#long').scrollTop = 40; setInterval(() => (document.querySelector('#clock').textContent = Date.now()), 100)`)
      await vi.waitFor(async () => expect(await at()).toBe(40), 5_000)
    })

    it('stays where the person scrolled it, in the page too, past its end the page scrolls, and goes where the page scrolls it later', async () => {
      await over()
      await page.mouse.wheel(0, 100)
      await vi.waitFor(async () => expect(await at()).toBe(140), 2_000)
      await later()
      expect(await at()).toBe(140)
      expect(asked().at(-1)).toMatchObject({ y: 140 })
      await page.mouse.wheel(0, 2_000)
      await later()
      expect(await at()).toBe(await end())
      await page.mouse.wheel(0, 300)
      await vi.waitFor(async () => expect(await at('page')).toBeGreaterThan(0), 2_000)
      run(`document.querySelector('#long').scrollTop = 20`)
      await vi.waitFor(async () => expect(await at()).toBe(20), 5_000)
    })

    it('goes at once where the page scrolls it with a new text', async () => {
      await over()
      await page.mouse.wheel(0, 100)
      await vi.waitFor(async () => expect(await at()).toBe(140), 2_000)
      // The mirror scrolls first: a script run before the person's scroll reaches the page is undone by it.
      await vi.waitFor(() => {
        run(`fetch('/seen?' + document.querySelector('#long').scrollTop)`)
        expect(seen).toContain('140')
      }, 5_000)
      // The task goes on past the next frame, as on a busy machine: the scroll is heard before the new text is.
      run(`{ const long = document.querySelector('#long'); long.value += ' more'; long.scrollTop = 20; for (const until = performance.now() + 100; performance.now() < until;); }`)
      await later()
      expect(await at()).toBe(20)
    })

    it('stays at its end though the end of the page\'s own field comes sooner', async () => {
      await inner().evaluate(`document.querySelector('#long').style.lineHeight = '22px'`)
      await over()
      await page.mouse.wheel(0, 2_000)
      await later()
      expect(await at()).toBe(await end())
    })

    it('does not pull the page\'s field back when its own end comes sooner', async () => {
      await inner().evaluate(`document.querySelector('#long').style.cssText += ';overflow-anchor:none;line-height:18px'`)
      run(`document.querySelector('#long').scrollTop = 9999`)
      await vi.waitFor(async () => expect(await at()).toBe(await end()), 5_000)
      run(`{ const long = document.querySelector('#long'); long.value = long.value.slice(0, 200); long.scrollTop = 9999 }`)
      await vi.waitFor(async () => expect(await inner().locator('#long').inputValue()).toHaveLength(200), 5_000)
      await later()
      expect(asked()).toEqual([])
    })

    it('stays with the caret while the person types', async () => {
      await inner().locator('#long').click()
      await later()
      hold = true
      await page.keyboard.insertText('word\n'.repeat(30))
      await page.waitForTimeout(300)
      const typed = await at()
      expect(typed).toBeGreaterThan(300)
      // One batch at a time: the live ones go on only after those held.
      while (kept.length > 0) await draw(kept.shift()!)
      hold = false
      await later()
      expect(Math.abs((await at()) - typed)).toBeLessThan(40)
    })
  })

  it('scrolls a block in a component in the page too, and here where the page scrolls it, told whole again too', async () => {
    await opens('/components')
    await vi.waitFor(async () => expect(await inner().evaluate('document.title')).toBe('Components'), 10_000)
    const BOX = `document.getElementById('room').shadowRoot.querySelector('div')`
    run(`rooted('room', '<div style="width:300px;height:100px;overflow:auto"><p style="height:900px">words</p></div>')`)
    const here = () => inner().evaluate<number>(`${BOX}?.scrollTop`)
    const there = async () => {
      const before = seen.length
      run(`fetch('/seen?' + ${BOX}.scrollTop)`)
      await vi.waitFor(() => expect(seen.length).toBeGreaterThan(before), 5_000)
      return Number(seen.at(-1))
    }
    const goes = async (byPerson: number, byPage: number) => {
      await inner().evaluate(`${BOX}.scrollTop = ${byPerson}`)
      await vi.waitFor(async () => expect(await there()).toBe(byPerson), 5_000)
      run(`${BOX}.scrollTop = ${byPage}`)
      await vi.waitFor(async () => expect(await here()).toBe(byPage), 5_000)
    }
    await vi.waitFor(async () => expect(await here()).toBe(0), 5_000)
    await goes(300, 100)
    await joined()
    await vi.waitFor(async () => expect(await here()).toBe(100), 5_000)
    await goes(400, 200)
  })

  describe('a component with styles of its own', () => {
    beforeEach(async () => {
      await opens('/components')
      await vi.waitFor(async () => expect(await inner().evaluate('document.title')).toBe('Components'), 10_000)
    })
    const color = (id: string) => inner().evaluate(`(() => { const at = document.getElementById(${JSON.stringify(id)}); return at && getComputedStyle(at.shadowRoot?.querySelector('p') ?? at).color })()`)
    const drawn = (id: string, value: string) => vi.waitFor(async () => expect(await color(id)).toBe(value), 5_000)

    it('is drawn with those it took before the page was recorded', () => drawn('early', 'rgb(1, 2, 3)'))

    it('is drawn with those it takes later, another component with the same ones too, and loses them with the page', async () => {
      await page.waitForTimeout(300)
      run(`globalThis.shared = sheet('p{color:rgb(4, 5, 6)}'); document.getElementById('late').shadowRoot.adoptedStyleSheets.push(shared)`)
      await drawn('late', 'rgb(4, 5, 6)')
      run(`document.getElementById('early').shadowRoot.adoptedStyleSheets.push(shared)`)
      await drawn('early', 'rgb(4, 5, 6)')
      run(`document.getElementById('early').shadowRoot.adoptedStyleSheets.pop()`)
      await drawn('early', 'rgb(1, 2, 3)')
      run(`document.getElementById('late').shadowRoot.adoptedStyleSheets = []`)
      await drawn('late', 'rgb(0, 0, 0)')
    })

    it('is drawn with them when its root came later, still empty', async () => {
      run(`rooted('room', '').adoptedStyleSheets = [sheet(':host{color:rgb(7, 8, 9)}')]`)
      await drawn('room', 'rgb(7, 8, 9)')
      run(`{ const other = document.createElement('div'); other.id = 'other'; document.body.append(other) }`)
      run(`{ const root = rooted('other', ''); setTimeout(() => root.adoptedStyleSheets.push(sheet(':host{color:rgb(9, 8, 7)}')), 300) }`)
      await drawn('other', 'rgb(9, 8, 7)')
    })

    it('keeps them when it is moved, and when another viewer joins', async () => {
      await drawn('early', 'rgb(1, 2, 3)')
      run(`document.getElementById('room').append(document.getElementById('early'))`)
      await inner().locator('#room #early').waitFor({ state: 'attached' })
      await drawn('early', 'rgb(1, 2, 3)')
      await joined()
      await drawn('early', 'rgb(1, 2, 3)')
    })

    it('is drawn with them in a frame of the page', async () => {
      run(`{ const frame = document.createElement('iframe'); frame.srcdoc = '<div id="in"></div><p id="plain">plain</p>'; document.getElementById('room').append(frame); frame.onload = () => setTimeout(() => { const made = (css) => { const one = new frame.contentWindow.CSSStyleSheet(); one.replaceSync(css); return one }; const root = frame.contentDocument.getElementById('in').attachShadow({ mode: 'open' }); root.innerHTML = '<p>words</p>'; setTimeout(() => { root.adoptedStyleSheets.push(made('p{color:rgb(1, 1, 1)}')); frame.contentDocument.adoptedStyleSheets.push(made('p{color:rgb(2, 2, 2)}')) }, 300) }, 300) }`)
      const field = inner().frameLocator('#room iframe')
      const colorOf = (at: Locator) => at.evaluate((each) => getComputedStyle(each).color, undefined, { timeout: 1_000 })
      await vi.waitFor(async () => expect([await colorOf(field.locator('#in p')), await colorOf(field.locator('#plain'))]).toEqual(['rgb(1, 1, 1)', 'rgb(2, 2, 2)']), 8_000)
    })

    describe('with a block in it that scrolls', () => {
      const BLOCK = '<div style="width:300px;height:50px;overflow:auto"><p style="height:300px">words</p></div>'
      const width = (root: string) => inner().evaluate(`${root}?.querySelector('p')?.offsetWidth`)
      const wide = (root: string) => vi.waitFor(async () => expect(await width(root)).toBe(300), 5_000)
      const LATE = `document.getElementById('late').shadowRoot`

      it('shows no scroll bar, whatever styles it takes and loses, and when another viewer joins', async () => {
        run(`${LATE}.innerHTML = '${BLOCK}'`)
        await wide(LATE)
        run(`${LATE}.adoptedStyleSheets = [sheet('p{color:rgb(4, 5, 6)}')]`)
        await drawn('late', 'rgb(4, 5, 6)')
        expect(await width(LATE)).toBe(300)
        run(`${LATE}.adoptedStyleSheets.push(sheet('p{color:rgb(5, 6, 7)}'))`)
        await drawn('late', 'rgb(5, 6, 7)')
        expect(await width(LATE)).toBe(300)
        run(`${LATE}.adoptedStyleSheets = []`)
        await drawn('late', 'rgb(0, 0, 0)')
        expect(await width(LATE)).toBe(300)
        await joined()
        await wide(LATE)
      })

      it('shows none when its root comes later than it, in another component and in a frame', async () => {
        run(`rooted('room', '${BLOCK}')`)
        await wide(`document.getElementById('room').shadowRoot`)
        run(`{ const deep = document.createElement('div'); deep.id = 'deep'; deep.attachShadow({ mode: 'open' }).innerHTML = '${BLOCK}'; ${LATE}.append(deep) }`)
        await wide(`${LATE}.getElementById('deep')?.shadowRoot`)
        run(`{ const frame = document.createElement('iframe'); frame.id = 'framed'; frame.srcdoc = '<div id="in"></div>'; frame.onload = () => { frame.contentDocument.getElementById('in').attachShadow({ mode: 'open' }).innerHTML = '${BLOCK}' }; document.body.append(frame) }`)
        await wide(`document.getElementById('framed')?.contentDocument?.getElementById('in')?.shadowRoot`)
      })
    })
  })

  it('shows a component the page defines later, in the document, a frame and a shadow root, and one a frame alone knows', async () => {
    await opens('/defined')
    await vi.waitFor(async () => expect(await inner().evaluate('document.title')).toBe('Defined'), 10_000)
    const shown = () => inner().evaluate(`(() => {
      const of = (root, name) => { const at = root?.querySelector(name); return at ? at.checkVisibility() : null }
      const frame = document.querySelector('iframe').contentDocument
      return { top: of(document, 'my-late'), shaded: of(document.querySelector('#host').shadowRoot, 'my-late'), framed: of(frame, 'my-late'), own: of(frame, 'my-own'), added: of(frame, '#added my-own') }
    })()`)
    await vi.waitFor(async () => expect(await shown()).toEqual({ top: false, shaded: false, framed: false, own: true, added: null }), 5_000)

    run(`for (const view of [window, document.querySelector('iframe').contentWindow]) view.eval('customElements.define("my-late", class extends HTMLElement {})'); document.querySelector('iframe').contentDocument.body.insertAdjacentHTML('beforeend', '<div id="added"><my-own>more</my-own></div>')`)
    await vi.waitFor(async () => expect(await shown()).toEqual({ top: true, shaded: true, framed: true, own: true, added: true }), 5_000)
  })

  it('shows what is added to a frame that was recorded while still empty', async () => {
    run(`location.href = '/slow-framed'`)
    const texts = () => inner().evaluate(`[...document.querySelector('iframe')?.contentDocument?.querySelectorAll('p') ?? []].map((each) => each.textContent)`)
    await vi.waitFor(async () => expect(await texts()).toEqual(['first']), 15_000)
    run(`document.querySelector('iframe').contentDocument.body.insertAdjacentHTML('beforeend', '<p>later</p>')`)
    await vi.waitFor(async () => expect(await texts()).toEqual(['first', 'later']), 5_000)
  })

  describe('a modal dialog of the page', () => {
    const dialog = () => inner().locator('#ask')
    const opened = async () => {
      run(`document.querySelector('#ask').showModal()`)
      await vi.waitFor(async () => expect(await dialog().evaluate((each) => each.matches(':modal'), undefined, { timeout: 1_000 })).toBe(true), 5_000)
    }
    /** The button that was under the dialog reaches the page. */
    const free = async () => {
      await inner().locator('#two').click({ timeout: 5_000 })
      await vi.waitFor(() => expect(seen).toEqual(['two']), 5_000)
    }

    beforeEach(async () => {
      run(`{ const ask = document.createElement('dialog'); ask.id = 'ask'; ask.innerHTML = '<button id="close">Close it</button>'; ask.firstChild.onclick = () => ask.close(); document.body.append(ask) }`)
      await dialog().waitFor({ state: 'attached' })
      await opened()
    })

    it('leaves the page to be pressed once it is closed, the second time too', async () => {
      await dialog().locator('#close').click()
      await dialog().waitFor({ state: 'hidden' })
      await free()
      seen.length = 0
      await opened()
      await dialog().locator('#close').click()
      await dialog().waitFor({ state: 'hidden' })
      await free()
    })

    it('leaves the page to be pressed once Escape has closed it', async () => {
      await dialog().locator('#close').focus()
      await page.keyboard.press('Escape')
      await dialog().waitFor({ state: 'hidden' })
      await free()
    })

    it('leaves the page to be pressed once the page has taken it away open', async () => {
      run(`document.querySelector('#ask').remove()`)
      await dialog().waitFor({ state: 'detached' })
      await free()
    })

    it('leaves the keyboard to the chat when it closes, though a field of the page had it before', async () => {
      run(`document.querySelector('#ask').close()`)
      await dialog().waitFor({ state: 'hidden' })
      await inner().locator('#word').click()
      await page.waitForTimeout(1_000)
      await opened()
      await chat()
      run(`document.querySelector('#ask').close()`)
      await dialog().waitFor({ state: 'hidden' })
      await chatHas()
    })

    describe('opened while the person writes in the chat', () => {
      const closed = async () => {
        run(`document.querySelector('#ask').close()`)
        await dialog().waitFor({ state: 'hidden' })
      }

      it('leaves the keyboard there, and takes it once the person comes into it', async () => {
        await closed()
        await chat()
        await opened()
        await chatHas()
        await dialog().locator('#close').click()
        await dialog().waitFor({ state: 'hidden' })
        await free()
      })

      it('leaves it there when the dialog comes with the whole page', async () => {
        await chat()
        await joined()
        await vi.waitFor(async () => expect(await dialog().evaluate((each) => each.matches(':modal'), undefined, { timeout: 1_000 })).toBe(true), 5_000)
        await chatHas()
      })

      it('leaves it there when the dialog is added open', async () => {
        await closed()
        await chat()
        run(`{ const late = document.createElement('dialog'); late.id = 'late'; late.innerHTML = '<input>'; document.body.append(late); late.showModal() }`)
        await vi.waitFor(async () => expect(await inner().locator('#late').evaluate((each) => each.matches(':modal'), undefined, { timeout: 1_000 })).toBe(true), 5_000)
        await chatHas()
      })

      it('leaves it there when the dialog stays open but is modal no more', async () => {
        await closed()
        await inner().locator('#word').click()
        await page.waitForTimeout(1_000)
        await opened()
        await chat()
        run(`{ const ask = document.querySelector('#ask'); ask.close(); ask.show() }`)
        await vi.waitFor(async () => expect(await dialog().evaluate((each) => each.matches('[open]:not(:modal)'))).toBe(true), 5_000)
        await chatHas()
      })
    })

    it('has the focus where the page has it while the keyboard is here', async () => {
      run(`{ const ask = document.querySelector('#ask'); ask.close(); ask.insertAdjacentHTML('beforeend', '<input id="answer" autofocus>') }`)
      await dialog().waitFor({ state: 'hidden' })
      await inner().locator('#word').click()
      await page.waitForTimeout(1_000)
      await opened()
      await vi.waitFor(async () => expect(await focused()).toBe('answer'), 5_000)
    })
  })

  describe('what the page opens in the top layer of a frame or of a shadow root (BTN-2475)', () => {
    /** \`#pop\` and \`#ask\` over a block that covers their place. */
    const HELD = `'<style>body{margin:0} div.cover{position:relative;z-index:9;height:300px;background:#cde}</style><div popover="manual" id="pop">popped</div><dialog id="ask">asked</dialog><div class="cover"></div>'`
    const places = {
      'a frame': { make: (then = '') => `{ const frame = document.createElement('iframe'); frame.style.cssText = 'width:600px;height:400px'; frame.srcdoc = ${HELD}; frame.onload = () => { const at = frame.contentDocument; ${then} }; document.querySelector('#room').append(frame) }`, at: `document.querySelector('#room iframe')?.contentDocument` },
      'a shadow root': { make: (then = '') => `{ const host = document.createElement('section'); document.querySelector('#room').append(host); const at = host.attachShadow({ mode: 'open' }); at.innerHTML = ${HELD}; ${then} }`, at: `document.querySelector('#room section')?.shadowRoot` },
    }
    /** Whether the element is open and seen over everything at its own place. */
    const state = (at: string, of: string, open: string) =>
      inner().evaluate(`(() => {
        const root = ${at}
        const element = root?.querySelector('${of}')
        if (!element) return null
        if (!element.matches('${open}')) return 'closed'
        const { x, y, width, height } = element.getBoundingClientRect()
        return root.elementFromPoint(x + width / 2, y + height / 2) === element ? 'over' : 'under'
      })()`)
    const popped = (at: string) => state(at, '#pop', ':popover-open')
    const asked = (at: string) => state(at, '#ask', ':modal')

    it.each(Object.entries(places))('opens and closes a popover in %s as the page does', async (_, { make, at }) => {
      run(make())
      await vi.waitFor(async () => expect(await popped(at)).toBe('closed'), 5_000)
      run(`${at}.querySelector('#pop').showPopover()`)
      await vi.waitFor(async () => expect(await popped(at)).toBe('over'), 5_000)
      run(`${at}.querySelector('#pop').hidePopover()`)
      await vi.waitFor(async () => expect(await popped(at)).toBe('closed'), 5_000)
      run(`${at}.querySelector('#pop').showPopover()`)
      await vi.waitFor(async () => expect(await popped(at)).toBe('over'), 5_000)
      await joined()
      await vi.waitFor(async () => expect(await popped(at)).toBe('over'), 5_000)
    })

    it.each(Object.entries(places))('shows a popover that came already open with %s', async (_, { make, at }) => {
      run(make(`at.querySelector('#pop').showPopover()`))
      await vi.waitFor(async () => expect(await popped(at)).toBe('over'), 5_000)
    })

    it.each(Object.entries(places))('opens a modal dialog in %s as the page does', async (_, { make, at }) => {
      run(make())
      await vi.waitFor(async () => expect(await asked(at)).toBe('closed'), 5_000)
      run(`${at}.querySelector('#ask').showModal()`)
      await vi.waitFor(async () => expect(await asked(at)).toBe('over'), 5_000)
      await joined()
      await vi.waitFor(async () => expect(await asked(at)).toBe('over'), 5_000)
      run(`${at}.querySelector('#ask').close()`)
      await vi.waitFor(async () => expect(await asked(at)).toBe('closed'), 5_000)
    })

    it.each(Object.entries(places))('shows a modal dialog that came already open with %s', async (_, { make, at }) => {
      run(make(`at.querySelector('#ask').showModal()`))
      await vi.waitFor(async () => expect(await asked(at)).toBe('over'), 5_000)
    })
  })

  it('leaves what a script has animated where it ended, until the animation is dropped', async () => {
    const MOVE = `{ const at = (of) => of.animate([{ transform: 'none', opacity: 0.2 }, { transform: 'translateX(300px)', opacity: 0.9 }], { duration: 100, fill: 'forwards' })`
    run(`document.querySelector('#room').innerHTML = '<div id="card" style="opacity:0">card</div><div id="host"></div>'; document.querySelector('#host').attachShadow({ mode: 'open' }).innerHTML = '<p>words</p>'`)
    run(`${MOVE}; window.moved = at(document.querySelector('#card')); at(document.querySelector('#host').shadowRoot.querySelector('p')) }`)
    const styleOf = (of: string) => inner().evaluate(`(() => { const at = ${of}; if (!at) return null; const { transform, opacity } = getComputedStyle(at); return [transform, opacity] })()`)
    const ended = ['matrix(1, 0, 0, 1, 300, 0)', '0.9']
    const CARD = `document.querySelector('#card')`
    const WORDS = `document.querySelector('#host')?.shadowRoot?.querySelector('p')`
    await vi.waitFor(async () => expect([await styleOf(CARD), await styleOf(WORDS)]).toEqual([ended, ended]), 5_000)
    run(`document.body.append(document.querySelector('#card'))`)
    await inner().locator('body > #card').waitFor({ state: 'attached' })
    await vi.waitFor(async () => expect(await styleOf(CARD)).toEqual(ended), 5_000)
    await joined()
    await vi.waitFor(async () => expect(await styleOf(CARD)).toEqual(ended), 5_000)
    run('moved.cancel()')
    await vi.waitFor(async () => expect(await styleOf(CARD)).toEqual(['none', '0']), 5_000)
  })

  describe('an element the page opens on the full screen', () => {
    const FILM = `'<div class="film"><canvas width="40" height="20"></canvas></div><button>Fill</button>'`
    const FILL = `button.onclick = () => button.getRootNode().querySelector('.film').requestFullscreen()`
    const STYLE = `'<style>.film{width:100px;height:50px;overflow:hidden;background:#cde} .film:fullscreen{background:rgb(1, 2, 3)}</style>'`
    const places = {
      'the document': { make: `document.querySelector('#room').innerHTML = ${STYLE} + ${FILM}; { const button = document.querySelector('#room button'); ${FILL} }`, at: `document.querySelector('#room')`, button: () => inner().locator('#room button'), exit: 'document.exitFullscreen()' },
      'a shadow root': { make: `{ const root = document.querySelector('#room').attachShadow({ mode: 'open' }); root.innerHTML = ${STYLE} + ${FILM}; const button = root.querySelector('button'); ${FILL} }`, at: `document.querySelector('#room').shadowRoot`, button: () => inner().locator('#room button'), exit: 'document.exitFullscreen()' },
      'a frame': { make: `{ const frame = document.createElement('iframe'); frame.allowFullscreen = true; frame.srcdoc = ${STYLE} + ${FILM}; frame.onload = () => { const button = frame.contentDocument.querySelector('button'); ${FILL} }; document.querySelector('#room').append(frame) }`, at: `document.querySelector('#room iframe')?.contentDocument`, button: () => inner().frameLocator('#room iframe').locator('button'), exit: `document.querySelector('#room iframe').contentDocument.exitFullscreen()` },
    }
    /** The film's place in the view of the tab, and its colour: 'filled', or its own. */
    const film = (at: string) => inner().evaluate(`(() => {
      const film = ${at}?.querySelector('.film')
      if (!film) return null
      const { width, height } = film.getBoundingClientRect()
      const frame = film.ownerDocument.defaultView.frameElement
      const filled = width === innerWidth && height === innerHeight && (!frame || frame.getBoundingClientRect().width === innerWidth)
      return { filled, size: filled ? 'view' : width + '×' + height, color: getComputedStyle(film).backgroundColor }
    })()`)
    const FILLED = { filled: true, size: 'view', color: 'rgb(1, 2, 3)' }
    const BACK = { filled: false, size: '100×50', color: 'rgb(204, 221, 238)' }

    it.each(Object.entries(places))('fills the view of the tab from %s, and goes back by Escape and by the page', async (_, { make, at, button, exit }) => {
      run(make)
      await vi.waitFor(async () => expect(await film(at)).toEqual(BACK), 5_000)
      await button().click()
      await vi.waitFor(async () => expect(await film(at)).toEqual(FILLED), 5_000)
      await joined()
      await vi.waitFor(async () => expect(await film(at)).toEqual(FILLED), 5_000)

      await page.keyboard.press('Escape')
      await vi.waitFor(async () => expect(await film(at)).toEqual(BACK), 5_000)

      await button().click()
      await vi.waitFor(async () => expect(await film(at)).toEqual(FILLED), 5_000)
      run(exit)
      await vi.waitFor(async () => expect(await film(at)).toEqual(BACK), 5_000)
    })

    it('lays the picture of what is inside it at the new place and over it, though a block around clips', async () => {
      run(places['the document'].make.replace(`querySelector('.film').requestFullscreen()`, `querySelector('canvas').requestFullscreen()`))
      channel.cast!({ picture: true, mirror: true })
      /** The picture of the canvas: how large it is, and whether it stands in the top layer, over what is there. */
      const part = () => page.mainFrame().childFrames()[0]!.evaluate(`[...document.querySelectorAll('.part')].map((each) => ({ width: each.offsetWidth, height: each.offsetHeight, over: each.matches(':popover-open') }))`)
      await vi.waitFor(async () => expect(await part()).toEqual([{ width: 40, height: 20, over: false }]), 5_000)
      await places['the document'].button().click()
      const view = (await inner().evaluate('({ width: innerWidth, height: innerHeight })')) as { width: number; height: number }
      await vi.waitFor(async () => expect(await part()).toEqual([{ ...view, over: true }]), 5_000)
      await page.keyboard.press('Escape')
      await vi.waitFor(async () => expect(await part()).toEqual([{ width: 40, height: 20, over: false }]), 5_000)
    })
  })

  it('holds what only a script sets: a disabled sheet, a registered property, a state of a component, a half-ticked box (BTN-2500)', async () => {
    run(`const room = document.querySelector('#room')
      room.innerHTML = '<style id="off">#kept{color:rgb(1, 2, 3)}</style><style>#wide{width:var(--wide);height:5px} my-part{display:block;height:5px} my-part:state(on){height:40px} #adopted{height:5px}</style><p id="kept">k</p><div id="wide"></div><my-part></my-part><input type="checkbox" id="half"><div id="host"></div>'
      customElements.define('my-part', class extends HTMLElement { constructor() { super(); this.inside = this.attachInternals() } })
      CSS.registerProperty({ name: '--wide', syntax: '<length>', inherits: false, initialValue: '42px' })
      const shade = document.querySelector('#host').attachShadow({ mode: 'open' })
      shade.innerHTML = '<p>shaded</p>'
      const made = new CSSStyleSheet()
      made.replaceSync('p{color:rgb(4, 5, 6)}')
      shade.adoptedStyleSheets = [made]`.replaceAll('\n', ';'))
    const seen = () =>
      inner().evaluate(`(() => {
        const style = (at) => getComputedStyle(at)
        const host = document.querySelector('#host')
        return [style(document.querySelector('#kept')).color, style(document.querySelector('#wide')).width, style(document.querySelector('my-part')).height, document.querySelector('#half').indeterminate, style(host.shadowRoot.querySelector('p')).color]
      })()`)
    await vi.waitFor(async () => expect(await seen()).toEqual(['rgb(1, 2, 3)', '42px', '5px', false, 'rgb(4, 5, 6)']), 5_000)
    run(`document.querySelector('#off').sheet.disabled = true
      document.querySelector('my-part').inside.states.add('on')
      document.querySelector('#half').indeterminate = true
      document.querySelector('#host').shadowRoot.adoptedStyleSheets[0].disabled = true`.replaceAll('\n', ';'))
    const set = ['rgb(0, 0, 0)', '42px', '40px', true, 'rgb(0, 0, 0)']
    await vi.waitFor(async () => expect(await seen()).toEqual(set), 5_000)
    await joined()
    await vi.waitFor(async () => expect(await seen()).toEqual(set), 5_000)
    run(`document.querySelector('#off').sheet.disabled = false
      document.querySelector('my-part').inside.states.delete('on')
      document.querySelector('#half').indeterminate = false
      document.querySelector('#host').shadowRoot.adoptedStyleSheets[0].disabled = false`.replaceAll('\n', ';'))
    await vi.waitFor(async () => expect(await seen()).toEqual(['rgb(1, 2, 3)', '42px', '5px', false, 'rgb(4, 5, 6)']), 5_000)
  })

  it('draws many words written anew in the turn of one change', async () => {
    run(`document.querySelector('#room').innerHTML = Array.from({ length: 600 }, (_, i) => '<i>w' + i + '</i> ').join('')`)
    await vi.waitFor(async () => expect(await inner().locator('#room i').count()).toBe(600), 5_000)
    expect(await inner().evaluate(`document.querySelector('#room').childNodes.length`)).toBe(1_200)
    run(`{ const s = document.createElement('style'); s.append('#one{color:', 'rgb(1, 2, 3)}'); document.head.append(s) }`)
    await vi.waitFor(async () => expect(await inner().evaluate(`getComputedStyle(document.querySelector('#one')).color`)).toBe('rgb(1, 2, 3)'), 5_000)
  })
})
