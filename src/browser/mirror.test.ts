import type { ServerResponse } from 'node:http'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inflateSync } from 'node:zlib'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { secretInput } from '../../web/src/ui/secret.js'
import { ALL_FREE, site, testEngine, type Site } from './engine.fixture.js'
import { Browsers, type Caller } from './host.js'
import type { TabFrame, TabInput, TabSink } from './live.js'
import { scrubbed } from './mirror.js'
import { CARET, POPOVER, type Cast, type MirrorBatch } from './mirror-shape.js'

const engine = testEngine()
const ONE: Caller = { project: 'p1', task: 'ABC-1' }
const MIRROR: Cast = { picture: false, mirror: true }
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

/** Lets the test do something in the page: a line of code by the site's own stream. */
const DRIVEN = '<script>new EventSource("/run").onmessage = (e) => { (0, eval)(e.data); fetch("/seen", { method: "POST", body: "ran" }) }</script>'
const PAGE = `${DRIVEN}<title>Start</title><link rel="stylesheet" href="/style.css"><style>body{margin:0;height:3000px}</style>
<div id="room"></div><button id="b" style="width:80px;height:40px">press</button>
<input id="word" type="password"><input id="open"><img id="pic" src="/pixel.png"><p id="far" style="position:absolute;top:2500px">far</p><script>
const tell = (what) => fetch('/seen', { method: 'POST', body: what })
addEventListener('click', (e) => tell('click ' + e.target.id))
addEventListener('scroll', () => tell('scroll ' + scrollY))
</script>`
const CANVAS = `${DRIVEN}<title>Canvas</title><style>body{margin:0;height:3000px}</style><canvas id="c" width="200" height="100" style="position:absolute;left:40px;top:30px"></canvas><script>
const pen = document.querySelector('canvas').getContext('2d'); let n = 0
setInterval(() => { pen.fillStyle = n++ % 2 ? 'red' : 'blue'; pen.fillRect(0, 0, 200, 100) }, 30)
</script>`

/** Fields a page draws as dots: a key field as Even Keel's own page draws it, and two by their style alone. */
const DOTTED = `${DRIVEN}<title>Dotted</title><style>${readFileSync(new URL('../../web/src/ui/secret.css', import.meta.url), 'utf8')}</style>
<input id="key" value="sk-own-field" ${Object.entries(secretInput(true, true))
  .map(([name, value]) => `${name}="${value}"`)
  .join(' ')}><textarea id="note" style="-webkit-text-security: disc">note-styled-field</textarea>
<input id="typed" style="-webkit-text-security: disc"><input id="open" value="plain-name"><p id="room"></p>`

/** Chromium gives these rules back without their values: a longhand follows a shorthand with a variable. */
const LOSSY = `.a{padding:var(--one);padding-top:0}.b .a{padding:var(--two);padding-top:0}
@media (min-width:1px){/* } */ .a{padding:var(--three);padding-top:0}}
.pic{background:var(--ground) url(pic.png);background-size:9px}
.clip{background:var(--ground);background-clip:text}
.nest{margin:var(--four);margin-top:0;&:hover{margin:var(--five);margin-top:1px}}`

interface Node {
  id: number
  attributes?: Record<string, unknown>
  textContent?: string
  childNodes?: Node[]
}
interface Event {
  type: number
  data: { node?: Node; source?: number; tag?: string; payload?: { id: number; start: number; end: number; open?: boolean }; text?: string; adds?: Array<{ node: Node }>; attributes?: Array<{ id: number; attributes: Record<string, unknown> }>; texts?: Array<{ value: string }> }
}
const eventsOf = ({ body }: MirrorBatch): Event[] => JSON.parse(inflateSync(body).toString('utf8')) as Event[]
const nodesOf = (node: Node): Node[] => [node, ...(node.childNodes ?? []).flatMap(nodesOf)]

describe('the events of a mirror', () => {
  it('lose a password in every text, and keep the names the page is built by', () => {
    const hidden = { scrub: (text: string) => text.replaceAll('div', '***').replaceAll('77', '***') }
    expect(scrubbed([{ type: 2, data: { node: { id: 77, tagName: 'div', attributes: { title: 'my div' }, childNodes: [{ textContent: 'a 77' }] } } }], hidden)).toEqual([
      { type: 2, data: { node: { id: 77, tagName: 'div', attributes: { title: 'my ***' }, childNodes: [{ textContent: 'a ***' }] } } },
    ])
  })
})

describe.skipIf(engine === undefined)('a mirrored tab', { timeout: 30_000 }, () => {
  let local: Site
  let dir: string
  let browsers: Browsers
  let seen: string[]
  let drive: ServerResponse | undefined
  /** The pictures asked for and not given yet. */
  let late: ServerResponse[]

  beforeAll(async () => {
    local = await site({
      '/': PAGE,
      '/next': '<title>Next</title><h1 id="n">second page</h1>',
      '/scheme': `<title>Scheme</title><h1></h1><script>document.querySelector('h1').textContent = 'dark is ' + matchMedia('(prefers-color-scheme: dark)').matches</script>`,
      '/canvas': CANVAS,
      '/dotted': DOTTED,
      '/framed': `${DRIVEN}<title>Framed</title><style>body{margin:0}</style><iframe src="/canvas" style="position:absolute;left:100px;top:50px;width:300px;height:80px;border:5px solid"></iframe>`,
      '/shadow': `${DRIVEN}<title>Shadow</title><style>body{margin:0}</style><div id="host"></div><script>const at = document.querySelector('#host').attachShadow({ mode: 'open' }); at.innerHTML = '<canvas width="60" height="40" style="position:absolute;left:7px;top:9px"></canvas>'; at.querySelector('canvas').getContext('2d').fillRect(0, 0, 60, 40)</script>`,
      '/nested': `${DRIVEN}<title>Nested</title><iframe srcdoc="<p>outer words</p><iframe srcdoc='<p>inner words</p>'></iframe>"></iframe>`,
      '/scrolls': `${DRIVEN}<title>Scrolls</title><style>body{height:3000px}</style><div id="host"></div><iframe srcdoc="<div style='height:3000px'></div>"></iframe><script>document.querySelector('#host').attachShadow({ mode: 'open' }).innerHTML = '<div style="height:50px;overflow:auto"><p style="height:300px"></p></div>'</script>`,
      '/popped': `${DRIVEN}<title>Popped</title><iframe srcdoc="<div popover='manual' id='framed'>in a frame</div><script>document.querySelector('#framed').showPopover()</script>"></iframe><div id="host"></div><script>
const root = document.querySelector('#host').attachShadow({ mode: 'open' }); root.innerHTML = '<div popover="manual" id="shaded">in a root</div>'; root.querySelector('#shaded').showPopover()</script>`,
      '/style.css': (_req, res) => void res.writeHead(200, { 'content-type': 'text/css' }).end('#b{color:rgb(1,2,3)}'),
      '/lossy': `${DRIVEN}<title>Lossy</title><link id="far" rel="stylesheet" href="/deep/lossy.css"><style id="near">${LOSSY}</style><style id="made">.a{padding:var(--one);padding-top:0}</style><script>
const { sheet } = document.querySelector('#made'); sheet.insertRule('.new{color:red}', 0); sheet.insertRule('.last{color:blue}', 2)</script>`,
      '/own': `${DRIVEN}<title>Own</title><style>:root{--room:50px}</style><div id="stood"></div><div id="moved"></div><script>
const { style } = document.querySelector('#stood'); style.padding = 'var(--room)'; style.setProperty('padding-top', '0', 'important')</script>`,
      '/deep/lossy.css': (_req, res) => void res.writeHead(200, { 'content-type': 'text/css' }).end(`@import "more.css";${LOSSY}`),
      '/deep/more.css': (_req, res) => void res.writeHead(200, { 'content-type': 'text/css' }).end('.more{border:var(--six);border-left-width:0}'),
      '/pixel.png': (_req, res) => void res.writeHead(200, { 'content-type': 'image/png' }).end(PIXEL),
      '/late': `${DRIVEN}<title>Late</title><img id="plain" loading="lazy" src="/late.png?plain" width="9" height="9"><div id="host"></div><script>document.querySelector('#host').attachShadow({ mode: 'open' }).innerHTML = '<img id="shaded" loading="lazy" src="/late.png?shaded" width="9" height="9">'</script>`,
      '/sourced': `${DRIVEN}<title>Sourced</title><picture><source srcset="/none.avif" type="image/none" width="1" height="1"><source srcset="/none.png" media="print" width="2" height="2"><source srcset="/pixel.png" width="30" height="20"><img id="ready" width="5" height="5"></picture><picture><source srcset="/late.png?sourced" width="40"><img id="waits" width="5" height="5"></picture>`,
      '/late.png': (_req, res) => void late.push(res),
      '/secret.html': '<p>a page is no asset</p>',
      '/run': (_req, res) => void (drive = res.writeHead(200, { 'content-type': 'text/event-stream' })).flushHeaders(),
      '/seen': (req, res) => {
        let text = ''
        req.on('data', (chunk) => (text += String(chunk))).on('end', () => (seen.push(text), res.end()))
      },
    })
  })
  afterAll(() => local.close())
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'even-keel-mirror-'))
    seen = []
    drive = undefined
    late = []
    start()
  })
  const start = () => {
    browsers = new Browsers({
      ...ALL_FREE,
      dir,
      env: () => process.env,
      live: () => new Set(['ABC-1']),
      log: () => {},
      onChange: () => {},
      engine: { ready: async () => engine!, want: () => {}, problem: () => undefined, installed: () => engine, close: async () => {} },
    })
  }
  afterEach(async () => {
    await browsers.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })

  const watched = async (path: string, cast: Cast = MIRROR) => {
    await browsers.open(ONE, 'main', `${local.origin}${path}`)
    const batches: Array<MirrorBatch | null> = []
    const frames: TabFrame[] = []
    const sink: TabSink = { frame: async (frame) => void frames.push(frame), mirror: async (batch) => void batches.push(batch), files: () => {}, page: () => {}, ended: () => {} }
    const channel = await browsers.watch(ONE, 'main', sink, cast)
    const events = () => batches.flatMap((batch) => (batch === null ? [] : eventsOf(batch)))
    const nodes = () => events().flatMap(({ data }) => [...(data.node === undefined ? [] : nodesOf(data.node)), ...(data.adds ?? []).flatMap(({ node }) => nodesOf(node))])
    const idOf = (name: string) => nodes().find(({ attributes }) => attributes?.id === name)!.id
    if (cast.mirror) await vi.waitFor(() => expect(batches.length).toBeGreaterThan(0), 10_000)
    return { channel, batches, frames, events, nodes, idOf }
  }
  const run = async (js: string) => {
    await vi.waitFor(() => expect(drive).toBeDefined(), 5_000)
    const before = seen.filter((each) => each === 'ran').length
    drive!.write(`data: ${js}\n\n`)
    await vi.waitFor(() => expect(seen.filter((each) => each === 'ran').length).toBeGreaterThan(before), 5_000)
  }
  const saw = (what: string) => vi.waitFor(() => expect(seen).toContain(what), 5_000)
  const press = (id: number, x: number, y: number): TabInput[] => [
    { kind: 'mouse', type: 'down', x, y, clicks: 1, on: { id, fx: 0.5, fy: 0.5 } },
    { kind: 'mouse', type: 'up', x, y, clicks: 1 },
  ]

  it('tells the page whole first and then only what changes', async () => {
    const { batches, nodes, events, frames } = await watched('/')
    expect(batches[0]).toMatchObject({ full: true, width: 1280, height: 800 })
    expect(nodes().some(({ textContent }) => textContent === 'press')).toBe(true)
    await run(`document.querySelector('#room').append('fresh words')`)
    await vi.waitFor(() => expect(nodes().some(({ textContent }) => textContent === 'fresh words')).toBe(true), 5_000)
    expect(batches.filter((batch) => batch?.full)).toHaveLength(1)
    expect(new Set(batches.map((batch) => batch!.doc)).size).toBe(1)
    expect(events().filter(({ type }) => type === 2)).toHaveLength(1)
    expect(frames).toHaveLength(0)
  })

  it('tells a page drawn anew whole together with the documents of its frames, one in another too', async () => {
    const { batches } = await watched('/nested')
    const told = () => JSON.stringify(batches.flatMap((batch) => (batch === null ? [] : eventsOf(batch))))
    await vi.waitFor(() => expect(told()).toContain('inner words'), 5_000)
    const before = batches.length
    await run(`window[Symbol.for('even-keel.mirror')].full(true)`)
    await vi.waitFor(() => expect(batches.slice(before).some((batch) => batch!.full)).toBe(true), 5_000)
    const whole = JSON.stringify(eventsOf(batches.slice(before).find((batch) => batch!.full)!))
    expect(whole).toContain('outer words')
    expect(whole).toContain('inner words')
  })

  it.each([
    ['the document', `scrollTo(0, 100)`],
    ['a block in a shadow root', `document.querySelector('#host').shadowRoot.querySelector('div').scrollTop = 30`],
    ['a frame', `document.querySelector('iframe').contentWindow.scrollTo(0, 100)`],
  ])('says in its look how long ago %s was scrolled', async (_, scroll) => {
    await watched('/scrolls')
    const scrolled = async () => {
      await run(`window[Symbol.for('even-keel.mirror')].look().then((look) => fetch('/seen', { method: 'POST', body: 'scrolled ' + Math.round(look.scrolled) }))`)
      await vi.waitFor(() => expect(seen.some((each) => each.startsWith('scrolled '))).toBe(true), 5_000)
      return Number(seen.findLast((each) => each.startsWith('scrolled '))!.slice(9))
    }
    expect(await scrolled()).toBeGreaterThan(60_000)
    seen.length = 0
    await run(scroll)
    await new Promise((done) => setTimeout(done, 200))
    expect(await scrolled()).toBeLessThan(5_000)
  })

  it('starts whole again on another page', async () => {
    const { channel, batches, nodes } = await watched('/')
    channel.input([{ kind: 'url', url: `${local.origin}/next` }])
    await vi.waitFor(() => expect(nodes().some(({ textContent }) => textContent === 'second page')).toBe(true), 10_000)
    const wholes = batches.filter((batch) => batch!.full)
    expect(wholes).toHaveLength(2)
    expect(wholes[0]!.doc).not.toBe(wholes[1]!.doc)
  })

  it("stands an empty page for the browser's own page of an error, and goes on from it", async () => {
    await browsers.open(ONE, 'main', `${local.origin}/`)
    await browsers.open(ONE, 'main', 'http://127.0.0.1:1/').catch(() => {})
    const batches: Array<MirrorBatch | null> = []
    const ended = vi.fn()
    await browsers.watch(ONE, 'main', { frame: async () => {}, mirror: async (batch) => void batches.push(batch), files: () => {}, page: () => {}, ended }, MIRROR)
    await vi.waitFor(() => expect(batches).toHaveLength(1), 10_000)
    expect(batches[0]).toMatchObject({ full: true, width: 1280 })
    await browsers.open(ONE, 'main', `${local.origin}/next`)
    await vi.waitFor(() => expect(JSON.stringify(batches.flatMap((batch) => eventsOf(batch!)))).toContain('second page'), 10_000)
    expect(ended).not.toHaveBeenCalled()
  })

  it("shows the page in the viewer's theme, and tells it whole anew at a switch with what was typed (BTN-2441)", async () => {
    const { channel, batches } = await watched('/', { ...MIRROR, dark: true })
    expect(batches.map((batch) => batch!.dark)).toEqual([true])
    await run(`document.querySelector('#open').value = 'typed words'`)
    channel.cast!({ ...MIRROR, dark: false })
    await vi.waitFor(() => expect(batches.filter((batch) => batch!.full)).toHaveLength(2), 10_000)
    const again = batches.filter((batch) => batch!.full)[1]!
    expect(again.dark).toBe(false)
    expect(again.doc).not.toBe(batches[0]!.doc)
    expect(eventsOf(again).flatMap(({ data }) => (data.node === undefined ? [] : nodesOf(data.node))).find(({ attributes }) => attributes?.id === 'open')!.attributes!.value).toBe('typed words')
  })

  it("keeps the project's last theme for a tab nobody watches, a new one and one after a restart (BTN-2441)", async () => {
    await browsers.open(ONE, 'other', `${local.origin}/`)
    await watched('/', { ...MIRROR, dark: true })
    for (const name of ['late', 'other']) expect(await browsers.open(ONE, name, `${local.origin}/scheme`)).toContain('dark is true')
    await browsers.close()
    start()
    expect(await browsers.open(ONE, 'main', `${local.origin}/scheme`)).toContain('dark is true')
  })

  it('tells the page whole once more for one who joins, the same document with the same ids', async () => {
    const { channel, batches, idOf } = await watched('/')
    const before = idOf('b')
    channel.cast!({ ...MIRROR, full: true })
    await vi.waitFor(() => expect(batches.filter((batch) => batch!.full)).toHaveLength(2), 5_000)
    const again = batches.filter((batch) => batch!.full)[1]!
    expect(again.doc).toBe(batches[0]!.doc)
    expect(eventsOf(again).flatMap(({ data }) => (data.node === undefined ? [] : nodesOf(data.node))).find(({ attributes }) => attributes?.id === 'b')!.id).toBe(before)
  })

  it('never carries a password: typed, shown by the page in a text, or in another field', async () => {
    const { channel, batches, idOf, nodes } = await watched('/')
    channel.input([...press(idOf('word'), 5, 5), { kind: 'text', text: 'hunter-secret-9' }])
    await run(`document.querySelector('#room').append('you typed ' + document.querySelector('#word').value)`)
    await vi.waitFor(() => expect(nodes().some(({ textContent }) => textContent?.startsWith('you typed'))).toBe(true), 5_000)
    await run(`document.querySelector('#word').type = 'text'; document.querySelector('#open').value = document.querySelector('#word').value`)
    await run(`document.querySelector('#room').append('the end')`)
    await vi.waitFor(() => expect(nodes().some(({ textContent }) => textContent === 'the end')).toBe(true), 5_000)
    channel.cast!({ ...MIRROR, full: true })
    await vi.waitFor(() => expect(batches.filter((batch) => batch!.full)).toHaveLength(2), 5_000)
    for (const batch of batches) expect(inflateSync(batch!.body).toString('utf8')).not.toContain('hunter-secret-9')
  })

  it('never carries what a field drawn as dots holds: at first, typed, or after it is shown (BTN-2718)', async () => {
    const { channel, batches, idOf, nodes } = await watched('/dotted')
    channel.input([...press(idOf('typed'), 5, 5), { kind: 'text', text: 'hand-typed-field' }])
    await run(`document.querySelector('#room').append('you typed ' + document.querySelector('#typed').value)`)
    await vi.waitFor(() => expect(nodes().some(({ textContent }) => textContent?.startsWith('you typed'))).toBe(true), 5_000)
    await run(`document.querySelector('#key').removeAttribute('data-secret'); document.querySelector('#typed').removeAttribute('style'); document.querySelector('#note').removeAttribute('style')`)
    await run(`document.querySelector('#key').value = 'sk-own-after'; document.querySelector('#note').value = 'note-after-field'`)
    await run(`document.querySelector('#room').append(['shown', 'sk-own-after', 'note-after-field'].join(' '))`)
    await vi.waitFor(() => expect(nodes().some(({ textContent }) => textContent === 'shown ••• •••')).toBe(true), 5_000)
    channel.cast!({ ...MIRROR, full: true })
    await vi.waitFor(() => expect(batches.filter((batch) => batch!.full)).toHaveLength(2), 5_000)
    const all = batches.map((batch) => inflateSync(batch!.body).toString('utf8')).join('\n')
    expect(all).not.toMatch(/own-field|own-after|styled-field|after-field|hand-typed/)
    expect(all).toContain('plain-name')
  })

  it('does not take the beginnings of a password typed key by key for passwords of their own', async () => {
    const { channel, batches, idOf, nodes } = await watched('/')
    channel.input(press(idOf('word'), 5, 5))
    for (const key of 'press-9-far') channel.input([{ kind: 'key', type: 'down', key, code: '', keyCode: 0, text: key }, { kind: 'key', type: 'up', key, code: '', keyCode: 0 }])
    await vi.waitFor(() => expect(JSON.stringify(batches.flatMap((batch) => eventsOf(batch!)))).toContain('*'.repeat('press-9-far'.length)), 5_000)
    await run(`document.querySelector('#word').remove(); document.querySelector('#room').append('it was press-9-far')`)
    channel.cast!({ ...MIRROR, full: true })
    await vi.waitFor(() => expect(batches.filter((batch) => batch!.full)).toHaveLength(2), 5_000)
    const again = eventsOf(batches.filter((batch) => batch!.full)[1]!).flatMap(({ data }) => (data.node === undefined ? [] : nodesOf(data.node))).map(({ textContent }) => textContent)
    expect(again).toContain('press')
    expect(again).toContain('it was •••')
    expect(nodes().some(({ textContent }) => textContent?.includes('press-9'))).toBe(false)
  })

  it('presses the element of the mirror wherever the page has moved it', async () => {
    const { channel, idOf } = await watched('/')
    const id = idOf('b')
    await run(`document.querySelector('#room').style.height = '300px'`)
    channel.input(press(id, 40, 20))
    await saw('click b')
  })

  it('scrolls to an element the page moved out of view, and gives a press on a gone one to nobody', async () => {
    const { channel, idOf } = await watched('/')
    const [far, gone] = [idOf('far'), idOf('b')]
    channel.input(press(far, 5, 700))
    await saw('click far')
    await run(`document.querySelector('#b').remove()`)
    seen.length = 0
    channel.input([...press(gone, 40, 20), ...press(far, 5, 700)])
    await saw('click far')
    expect(seen.filter((each) => each.startsWith('click'))).toEqual(['click far'])
  })

  it('scrolls the page after the person', async () => {
    const { channel, events } = await watched('/')
    const page = events().find(({ type }) => type === 2)!.data.node!
    channel.input([{ kind: 'scroll', id: page.id, x: 0, y: 700 }])
    await saw('scroll 700')
  })

  it('tells where the caret of a field stands', async () => {
    const { channel, events, idOf } = await watched('/')
    channel.input([...press(idOf('open'), 5, 5), { kind: 'text', text: 'abc' }])
    await vi.waitFor(() => expect(events().filter(({ data }) => data.tag === CARET).at(-1)?.data.payload).toEqual({ id: idOf('open'), start: 3, end: 3 }), 5_000)
  })

  it('gives the pictures and the styles the page has, and nothing else', async () => {
    const { channel } = await watched('/')
    const style = await channel.asset!(`${local.origin}/style.css`)
    expect(style).toMatchObject({ type: 'text/css' })
    expect(Buffer.from(style!.body).toString('utf8')).toContain('rgb(1,2,3)')
    const picture = await channel.asset!(`${local.origin}/pixel.png`)
    expect(picture!.type).toBe('image/png')
    expect(Buffer.from(picture!.body).equals(PIXEL)).toBe(true)
    expect(await channel.asset!(`${local.origin}/secret.html`)).toBeUndefined()
  })

  it('tells a rule by its source where the browser gives it back without its values (BTN-2491)', async () => {
    const { events, nodes, batches, channel } = await watched('/lossy')
    const lost = /[{;]\s*-?[a-z][\w-]*:\s*;/
    const cssOf = (id: string) => nodes().findLast(({ attributes }) => attributes?.id === id)!.attributes!._cssText as string
    const check = () => {
      for (const id of ['near', 'far', 'made']) expect(cssOf(id)).not.toMatch(lost)
      for (const id of ['near', 'far']) expect([...cssOf(id).matchAll(/var\(--(\w+)\)/g)].map(([, name]) => name)).toEqual([...(id === 'far' ? ['six'] : []), 'one', 'two', 'three', 'ground', 'ground', 'four', 'five'])
      expect(cssOf('near')).toMatch(/\.b \.a\s*\{padding:var\(--two\)/)
      expect(cssOf('near')).toContain(`url("${local.origin}/pic.png")`)
      expect(cssOf('far')).toContain(`url("${local.origin}/deep/pic.png")`)
      // What a script added stands where it put it.
      expect(cssOf('made')).toMatch(/^\.new .*\.a\{padding:var\(--one\);padding-top:0\}\.last /)
    }
    check()
    expect(batches[0]!.full).toBe(true)
    channel.cast!({ ...MIRROR, full: true })
    await vi.waitFor(() => expect(events().filter(({ type }) => type === 2)).toHaveLength(2), 5_000)
    check()
    await run(`const link = document.createElement('link'); link.id = 'late'; link.rel = 'stylesheet'; link.href = '/deep/lossy.css?late'; document.head.append(link)`)
    const late = () => events().flatMap(({ data }) => data.attributes ?? []).map(({ attributes }) => attributes._cssText).find((css) => typeof css === 'string') ?? cssOf('late')
    await vi.waitFor(() => expect(late()).toContain('var(--five)'), 5_000)
    expect(late()).not.toMatch(lost)
  })

  it("tells the computed values where an element's own style loses them (BTN-2505)", async () => {
    const { events, nodes, idOf } = await watched('/own')
    const filled = 'padding-top: 0px !important; padding-right: 50px; padding-bottom: 50px; padding-left: 50px;'
    expect(nodes().find(({ attributes }) => attributes?.id === 'stood')!.attributes!.style).toBe(filled)
    await run(`const { style } = document.querySelector('#moved'); style.padding = 'var(--room)'; style.setProperty('padding-top', '0', 'important')`)
    const told = () => events().flatMap(({ data }) => data.attributes ?? []).find(({ id }) => id === idOf('moved'))?.attributes.style
    await vi.waitFor(() => expect(told()).toBe(filled), 5_000)
  })

  it('tells of a picture the page has only after the mirror began, in a shadow root too', async () => {
    const { events, idOf } = await watched('/late')
    await vi.waitFor(() => expect(late).toHaveLength(2), 5_000)
    const sources = () => events().flatMap(({ data }) => data.attributes ?? []).flatMap(({ id, attributes }) => (typeof attributes.src === 'string' ? [[id, attributes.src]] : []))
    expect(sources()).toEqual([])
    for (const res of late) res.writeHead(200, { 'content-type': 'image/png' }).end(PIXEL)
    await vi.waitFor(() => expect(sources().sort()).toEqual([[idOf('plain'), `${local.origin}/late.png?plain`], [idOf('shaded'), `${local.origin}/late.png?shaded`]].sort()), 5_000)
  })

  it('leaves the picture the page still draws while the next one is on its way', async () => {
    const { events, idOf } = await watched('/late')
    await vi.waitFor(() => expect(late).toHaveLength(2), 5_000)
    const told = () => events().flatMap(({ data }) => data.attributes ?? []).filter(({ id, attributes }) => id === idOf('plain') && 'src' in attributes).map(({ attributes }) => attributes.src)
    for (const res of late.splice(0)) res.writeHead(200, { 'content-type': 'image/png' }).end(PIXEL)
    await vi.waitFor(() => expect(told()).toEqual([`${local.origin}/late.png?plain`]), 5_000)
    await run(`document.querySelector('#plain').src = '/late.png?next'`)
    await vi.waitFor(() => expect(late).toHaveLength(1), 5_000)
    await vi.waitFor(() => expect(told()).toHaveLength(2), 5_000)
    expect(told()[1]).toBe(`${local.origin}/late.png?plain`)
    late[0]!.writeHead(200, { 'content-type': 'image/png' }).end(PIXEL)
    await vi.waitFor(() => expect(told()[2]).toBe(`${local.origin}/late.png?next`), 5_000)
  })

  /** A picture of another site, added after the mirror began: the page itself may not read it. */
  const added = async () => {
    const { channel, events, nodes, idOf } = await watched('/')
    const url = `${local.origin.replace('127.0.0.1', 'localhost')}/late.png?other`
    await run(`const it = new Image(); it.id = 'other'; it.src = '${url}'; document.querySelector('#room').append(it)`)
    await vi.waitFor(() => expect(nodes().some(({ attributes }) => attributes?.id === 'other')).toBe(true), 5_000)
    await vi.waitFor(() => expect(late).toHaveLength(1), 5_000)
    const again = () => events().flatMap(({ data }) => data.attributes ?? []).filter(({ id }) => id === idOf('other')).map(({ attributes }) => attributes.src)
    return { channel, url, again, nodes }
  }

  it('tells of a slow picture of another site once more when it comes, and gives it to who asked before (BTN-2493)', async () => {
    const { channel, url, again } = await added()
    const asked = channel.asset!(url)
    // Time for a second request of the page's, which there must be none of.
    await new Promise((done) => setTimeout(done, 500))
    expect(late).toHaveLength(1)
    late[0]!.writeHead(200, { 'content-type': 'image/png' }).end(PIXEL)
    await vi.waitFor(() => expect(again()).toEqual([url]), 5_000)
    const found = await asked
    expect(found && Buffer.from(found.body).equals(PIXEL)).toBe(true)
  })

  it('tells nothing more of a picture of another site that is not there (BTN-2493)', async () => {
    const { again, nodes } = await added()
    late.shift()!.writeHead(404).end()
    await run(`document.querySelector('#room').append('the end')`)
    await vi.waitFor(() => expect(nodes().some(({ textContent }) => textContent === 'the end')).toBe(true), 5_000)
    expect(again()).toEqual([])
  })

  it('gives a picture the address and the size its source has', async () => {
    const { events, nodes, idOf } = await watched('/sourced')
    const now = (name: string) => {
      const all = Object.assign({}, nodes().find(({ attributes }) => attributes?.id === name)!.attributes, ...events().flatMap(({ data }) => data.attributes ?? []).filter(({ id }) => id === idOf(name)).map(({ attributes }) => attributes)) as Record<string, unknown>
      return [String(all.src).split(',')[0], all.width ?? null, all.height ?? null]
    }
    await vi.waitFor(() => expect(now('ready')).toEqual([`${local.origin}/pixel.png`, '30', '20']), 5_000)
    expect(now('waits')).toEqual(['data:image/svg+xml', '40', null])
    await vi.waitFor(() => expect(late).toHaveLength(1), 5_000)
    late[0]!.writeHead(200, { 'content-type': 'image/png' }).end(PIXEL)
    await vi.waitFor(() => expect(now('waits')).toEqual([`${local.origin}/late.png?sourced`, '40', null]), 5_000)
  })

  it('tells of a picture that did not come: the page shows its words again', async () => {
    const { events, idOf } = await watched('/late')
    await vi.waitFor(() => expect(late).toHaveLength(2), 5_000)
    for (const res of late) res.writeHead(404).end()
    const told = () => events().flatMap(({ data }) => data.attributes ?? []).find(({ id }) => id === idOf('plain'))?.attributes.src
    await vi.waitFor(() => expect(told()).toBe(`${local.origin}/late.png?plain`), 5_000)
  })

  it('sends pictures only while a canvas is in view, and says where it is', async () => {
    const { channel, frames, idOf } = await watched('/canvas')
    await vi.waitFor(() => expect(frames.at(-1)?.info.boxes).toEqual([{ id: idOf('c'), box: { x: 40, y: 30, width: 200, height: 100 }, dx: 0, dy: 0 }]), 10_000)
    await run('scrollTo(0, 1500)')
    await new Promise((resolve) => setTimeout(resolve, 1_000))
    const before = frames.length
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(frames.length).toBe(before)
    channel.close()
  })

  it.each([
    ['a frame of the page, as much as the frame shows', '/framed', { box: { x: 145, y: 85, width: 200, height: 50 }, dx: 0, dy: 0 }],
    ['a shadow root', '/shadow', { box: { x: 7, y: 9, width: 60, height: 40 }, dx: 0, dy: 0 }],
  ])('finds a canvas in %s', async (_, path, box) => {
    const { frames } = await watched(path)
    await vi.waitFor(() => expect(frames.at(-1)?.info.boxes).toEqual([{ id: expect.any(Number) as number, ...box }]), 10_000)
  })

  it('tells of a popover in a frame and in a shadow root, open before the recording too (BTN-2475)', async () => {
    const { events, idOf } = await watched('/popped')
    const told = (name: string) => events().flatMap(({ data }) => (data.tag === POPOVER && data.payload!.id === idOf(name) ? [data.payload!.open] : []))
    for (const [name, root] of [['framed', `document.querySelector('iframe').contentDocument`], ['shaded', `document.querySelector('#host').shadowRoot`]] as const) {
      await vi.waitFor(() => expect(told(name).at(-1)).toBe(true), 5_000)
      await run(`${root}.querySelector('#${name}').hidePopover()`)
      await vi.waitFor(() => expect(told(name).at(-1)).toBe(false), 5_000)
      await run(`${root}.querySelector('#${name}').showPopover()`)
      await vi.waitFor(() => expect(told(name).at(-1)).toBe(true), 5_000)
    }
  })

  it('goes over to the picture and back', async () => {
    const { channel, batches, frames } = await watched('/')
    channel.cast!({ picture: true, mirror: false })
    await vi.waitFor(() => expect(frames.length).toBeGreaterThan(0), 5_000)
    expect(frames.at(-1)!.info.boxes).toBeUndefined()
    const told = batches.length
    await run(`document.querySelector('#room').append('unseen')`)
    channel.cast!({ ...MIRROR, full: true })
    await vi.waitFor(() => expect(batches.length).toBeGreaterThan(told), 5_000)
    expect(batches[told]).toMatchObject({ full: true })
    expect(inflateSync(batches[told]!.body).toString('utf8')).toContain('unseen')
  })
})
