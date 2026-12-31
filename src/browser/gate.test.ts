import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { Addresses } from './addresses.js'
import type { Asks } from './asks.js'
import type { ConsentAnswer, ConsentCard } from './consents.js'
import { ALL_FREE, site, testEngine, type Site } from './engine.fixture.js'
import { casesOf } from './grid.js'
import { Browsers, IDLE_MS, type BrowsersDeps, type Caller } from './host.js'
import type { TabInput, TabSink } from './live.js'
import { DEFAULT_RISKY } from './risky.js'
import { covers, siteOf, type SiteRules } from './sites.js'
import { stepsOf } from './steps.js'

const engine = testEngine()
const TASK: Caller = { project: 'p1', task: 'ABC-1' }
const CHAT: Caller = { project: 'p1', chat: 'chat-1' }

const WATCHED: TabSink = { frame: async () => {}, files: () => {}, page: () => {}, ended: () => {} }
/** Takes the tab over and presses nothing. */
const WHEEL: TabInput = { kind: 'wheel', x: 600, y: 300, dx: 0, dy: 10 }

const FOREIGN = {
  '/': '<title>Foreign</title><h1>Foreign</h1><a href="/next">Next page</a>',
  '/next': '<title>Next</title><h1>Next</h1>',
  '/shop': `<title>Shop</title><style>button{display:block;height:20px;width:200px}</style><h1>Shop</h1><p id="out">nothing yet</p>
    <button id="pay" onclick="send('/buy')">Pay now</button>
    <button id="bare" onclick="send('/bare')"></button>
    <button id="quiet" onclick="out.textContent = 'pressed'">More</button>
    <button id="twice" onclick="send('/one').then(() => send('/two'))"></button>
    <form action="/ordered" method="post"><input id="name" name="name"></form>
    <script>const send = (to) => fetch(to, { method: 'POST', body: 'x' }).then(() => (out.textContent = 'sent ' + to), () => (out.textContent = 'stopped ' + to))</script>`,
  '/calls': `<title>Calls</title><p id="out"></p><button id="call" onclick="fetch(decodeURIComponent(location.search.slice(1)), { method: 'POST', mode: 'no-cors', body: 'x' }).then(() => (out.textContent = 'called'), () => (out.textContent = 'stopped'))">More</button>`,
  '/framed': '<title>Framed</title><iframe width="600" height="300"></iframe><script>document.querySelector("iframe").src = decodeURIComponent(location.search.slice(1))</script>',
  '/ordered': '<title>Ordered</title><h1>Ordered</h1>',
  '/loads': '<title>Loads</title><h1>Loads</h1><script>fetch("/beacon", { method: "POST", body: "x" })</script>',
}

describe.skipIf(engine === undefined)('the consent gate', { timeout: 30_000 }, () => {
  let own: Site
  let foreign: Site
  let third: Site
  let dir: string
  let now: number
  let live: Set<string>
  let rules: SiteRules
  let asks: Asks
  let unattended: boolean
  let browsers: Browsers
  let posts: string[]

  const make = (more: Partial<BrowsersDeps> = {}) =>
    new Browsers({
      ...ALL_FREE,
      // Every site of a test is on loopback: the foreign one is foreign by its port.
      addresses: { placeOf: async (url, { own: sites }) => (new URL(url).port === new URL(foreign.origin).port && !covers(sites, url) ? 'foreign' : 'free') },
      rules: () => rules,
      asks: () => asks,
      risky: () => DEFAULT_RISKY,
      unattended: () => unattended,
      dir,
      env: () => process.env,
      live: () => live,
      log: () => {},
      onChange: () => {},
      now: () => now,
      engine: { ready: async () => engine!, want: () => {}, problem: () => undefined, installed: () => engine, close: async () => {} },
      ...more,
    })
  const act = (caller: Caller, ...steps: unknown[]) => browsers.act(caller, 'main', stepsOf(steps))
  /** The one card that waits now. */
  const card = async (): Promise<ConsentCard> => {
    await vi.waitFor(() => expect(browsers.consents.cards()).toHaveLength(1), 10_000)
    return browsers.consents.cards()[0]!
  }
  const answer = async (said: ConsentAnswer): Promise<ConsentCard> => {
    const asked = await card()
    browsers.consents.answer(asked.id, said)
    return asked
  }
  /** The foreign page open in the tab, as if a person had let it. */
  const openForeign = async (caller: Caller, path: string) => {
    const opened = browsers.open(caller, 'main', `${foreign.origin}${path}`)
    await answer('once')
    return opened
  }

  beforeAll(async () => {
    const post = (path: string) => (req: { method?: string }, res: { writeHead(status: number, headers: object): { end(text: string): void } }) => {
      if (req.method === 'POST') posts.push(path)
      res.writeHead(200, { 'content-type': 'text/html' }).end((FOREIGN as Record<string, string>)[path] ?? 'ok')
    }
    foreign = await site({ ...FOREIGN, ...Object.fromEntries(['/buy', '/bare', '/one', '/two', '/ordered', '/beacon'].map((path) => [path, post(path)])) })
    own = await site({
      '/': '<title>Own</title><h1>Own</h1>',
      '/away': (_req, res) => res.writeHead(302, { location: `${foreign.origin}/` }).end(),
      '/links': `<title>Links</title><a href="${foreign.origin}/">Go there</a><br><a href="${foreign.origin}/" target="_blank" rel="opener">New window</a><br><a href="${foreign.origin}/" target="_blank" rel="noopener">New window alone</a>`,
      '/send': `<title>Send</title><button onclick="fetch('/saved', { method: 'POST' }).then(() => (document.title = 'Saved'))">Delete</button>`,
      '/saved': (_req, res) => res.end(),
      '/hands': `<title>Hands</title><form action="${foreign.origin}/ordered" method="post"><button>Go on</button></form>`,
    })
    third = await site({ '/count': (req, res) => (posts.push(`third ${req.method}`), void res.end()) })
  })
  afterAll(() => Promise.all([own.close(), foreign.close(), third.close()]))
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'even-keel-gate-'))
    now = 1_000_000
    live = new Set(['ABC-1', 'chat-1'])
    rules = { own: [], allowed: [] }
    asks = { open: true, press: true, send: true, file: true }
    unattended = false
    posts = []
    browsers = make()
  })
  afterEach(async () => {
    await browsers.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })

  describe('a foreign site', () => {
    it('opens once a person says yes, and stays open in the tab', async () => {
      const opened = browsers.open(TASK, 'main', `${foreign.origin}/?token=abc`)
      expect(await answer('once')).toMatchObject({ project: 'p1', task: 'ABC-1', chat: null, tab: 'main', site: siteOf(foreign.origin), kind: 'open', address: `${foreign.origin}/` })
      expect(await opened).toContain('heading "Foreign"')
      expect((await act(TASK, { do: 'click', on: 'text=Next page' })).text).toContain('heading "Next"')
      const other = browsers.open(TASK, 'other', `${foreign.origin}/`)
      await answer('deny')
      await expect(other).rejects.toThrow('the person declined opening')
    })

    it('is refused, and the page before it stays', async () => {
      await browsers.open(TASK, 'main', `${own.origin}/links`)
      const pressed = act(TASK, { do: 'click', on: 'text=Go there' })
      await answer('deny')
      const { text, failed } = await pressed
      expect(failed).toBe(true)
      expect(text).toContain('the person declined opening')
      expect(await browsers.look(TASK, 'main', {})).toContain('"Links"')
    })

    it('is asked about when an own address leads to it', async () => {
      const opened = browsers.open(TASK, 'main', `${own.origin}/away`)
      expect((await card()).site).toBe(siteOf(foreign.origin))
      await answer('project')
      expect(await opened).toContain('heading "Foreign"')
    })

    it.each(['New window', 'New window alone'])('is asked about in a new window: %s', async (link) => {
      await browsers.open(TASK, 'main', `${own.origin}/links`)
      const pressed = act(TASK, { do: 'click', on: `text="${link}"` })
      await answer('once')
      expect((await pressed).text).toContain('the page opened a new tab: popup-1')
      expect(await browsers.look(TASK, 'popup-1', {})).toContain('heading "Foreign"')
    })

    it('refused in a new window leaves no window', async () => {
      await browsers.open(TASK, 'main', `${own.origin}/links`)
      const pressed = act(TASK, { do: 'click', on: 'text="New window"' })
      await answer('deny')
      expect((await pressed).text).toContain('the person declined opening')
      expect(await browsers.list(TASK)).toHaveLength(1)
    })

    it('of the project or allowed to it opens at once; only an own one needs no yes for a press', async () => {
      rules = { own: [], allowed: [siteOf(foreign.origin)] }
      await browsers.open(TASK, 'main', `${foreign.origin}/shop`)
      const pressed = act(TASK, { do: 'click', on: '#pay' })
      expect((await card()).kind).toBe('press')
      await answer('deny')
      expect((await pressed).failed).toBe(true)
      rules = { own: [siteOf(foreign.origin)], allowed: [] }
      expect((await act(TASK, { do: 'click', on: '#pay' })).text).toContain('sent /buy')
      expect(posts).toEqual(['/buy'])
    })
  })

  describe('a press', () => {
    it('with a word that sends waits each time, and one yes covers what it sends', async () => {
      await openForeign(TASK, '/shop')
      for (const said of ['once', 'once', 'deny'] as const) {
        const pressed = act(TASK, { do: 'click', on: '#pay' })
        expect(await answer(said)).toMatchObject({ kind: 'press', label: 'Pay now', site: siteOf(foreign.origin) })
        expect((await pressed).failed).toBe(said === 'deny')
      }
      expect(posts).toEqual(['/buy', '/buy'])
    })

    it('without a text is caught by what it sends, once for all of it', async () => {
      await openForeign(TASK, '/shop')
      const bare = act(TASK, { do: 'click', on: '#bare' })
      expect(await answer('deny')).toMatchObject({ kind: 'send', method: 'POST', address: `${foreign.origin}/bare` })
      expect((await bare).text).toContain('the person declined sending')
      expect(posts).toEqual([])
      const twice = act(TASK, { do: 'click', on: '#twice' })
      await answer('once')
      expect((await twice).text).toContain('sent /two')
      expect(posts).toEqual(['/one', '/two'])
    })

    it('that sends nothing needs no yes', async () => {
      await openForeign(TASK, '/shop')
      expect((await act(TASK, { do: 'click', on: '#quiet' })).text).toContain('pressed')
    })

    it('of Enter sends a form only after a yes', async () => {
      await openForeign(TASK, '/shop')
      const denied = act(TASK, { do: 'type', on: '#name', text: 'John' }, { do: 'press', on: '#name', text: 'Enter' })
      expect((await card()).kind).toBe('send')
      await answer('deny')
      expect((await denied).text).toContain('stopped at step 2 of 2')
      const pressed = act(TASK, { do: 'press', text: 'Enter' })
      await answer('once')
      expect((await pressed).text).toContain('heading "Ordered"')
      expect(posts).toEqual(['/ordered'])
    })

    it('stops the batch it is in', async () => {
      await openForeign(TASK, '/shop')
      const pressed = act(TASK, { do: 'click', on: '#pay' }, { do: 'click', on: '#quiet' })
      await answer('deny')
      expect((await pressed).text).toContain('Not done: 1')
      expect(await browsers.look(TASK, 'main', {})).toContain('nothing yet')
    })

    it('on an own site is free', async () => {
      await browsers.open(TASK, 'main', `${own.origin}/send`)
      expect((await act(TASK, { do: 'click', on: 'text=Delete' }, { do: 'wait', text: 'Delete' })).failed).toBe(false)
      expect(browsers.consents.cards()).toEqual([])
    })
  })

  it('lets a page send what it sends by itself when it loads', async () => {
    await openForeign(TASK, '/loads')
    await vi.waitFor(() => expect(posts).toEqual(['/beacon']))
    expect(browsers.consents.cards()).toEqual([])
  })

  it('refuses at once what a task needs a yes for in an unattended chain, and still asks for a chat', async () => {
    unattended = true
    await expect(browsers.open(TASK, 'main', `${foreign.origin}/`)).rejects.toThrow('the chain runs unattended')
    expect(browsers.consents.cards()).toEqual([])
    expect(await openForeign(CHAT, '/')).toContain('heading "Foreign"')
  })

  it.each([true, false])("never opens Even Keel's own address, whatever the machine is called in it, with the question on: %s", async (on) => {
    asks.open = on
    const port = Number(new URL(foreign.origin).port)
    const keel = await site({ '/': (_req, res) => res.writeHead(302, { location: `http://keel.localhost:${port}/` }).end() })
    await browsers.close()
    browsers = make({ addresses: new Addresses({ ports: () => [port], urls: () => [] }) })
    try {
      for (const host of ['127.0.0.1', 'localhost', 'keel.localhost', '[::ffff:127.0.0.1]', '127.1']) {
        await expect(browsers.open(TASK, 'main', `http://${host}:${port}/`)).rejects.toThrow('is closed to this browser')
      }
      await expect(browsers.open(TASK, 'main', `${keel.origin}/`)).rejects.toThrow('is closed to this browser')
      expect(browsers.consents.cards()).toEqual([])
    } finally {
      await keel.close()
    }
  })

  it("lets a person's own press through", async () => {
    await openForeign(TASK, '/shop')
    now += 60_000
    const channel = await browsers.watch(TASK, 'main', WATCHED)
    const at = { kind: 'mouse', x: 30, y: 90 } as const
    const click: TabInput[] = [{ ...at, type: 'down', button: 'left', clicks: 1 }, { ...at, type: 'up', button: 'left', clicks: 1 }]
    // The buttons stand one under another: whichever the point falls on, something is sent.
    for (let y = 60; y < 200 && posts.length === 0; y += 15) {
      channel.input(click.map((each) => ({ ...each, y }) as TabInput))
      await new Promise((resolve) => setTimeout(resolve, 150))
    }
    channel.close()
    expect(posts.length).toBeGreaterThan(0)
    expect(browsers.consents.cards()).toEqual([])
  })

  it("still asks for the agent's press that waited for the person in its tab", async () => {
    await openForeign(TASK, '/shop')
    const channel = await browsers.watch(TASK, 'main', WATCHED)
    channel.input([WHEEL])
    const pressed = act(TASK, { do: 'click', on: '#bare' })
    expect(await answer('once')).toMatchObject({ method: 'POST' })
    expect((await pressed).text).toContain('sent /bare')
    channel.close()
  })

  describe('a grid', () => {
    const grid = (caller: Caller, url: string, ...steps: unknown[]) => browsers.grid(caller, { url, cases: casesOf([{}, { theme: 'dark' }]), steps: steps.length === 0 ? [] : stepsOf(steps) })

    it('opens a foreign site only while it is open in a tab of its session, and asks nobody', async () => {
      await expect(grid(TASK, `${foreign.origin}/`)).rejects.toThrow('tab_grid asks nobody')
      await openForeign(TASK, '/')
      expect((await grid(TASK, `${foreign.origin}/`)).text).toContain('no errors')
      await expect(grid(CHAT, `${foreign.origin}/`)).rejects.toThrow('tab_grid asks nobody')
      await browsers.closeTab(TASK, 'main')
      await expect(grid(TASK, `${foreign.origin}/`)).rejects.toThrow('tab_grid asks nobody')
      expect(browsers.consents.cards()).toEqual([])
    })

    it('is stopped where an own address leads away, by a link, a window or a redirect', async () => {
      expect((await grid(TASK, `${own.origin}/away`)).text).toMatch(/1\. 1280x800: no picture: .*tab_grid asks nobody/)
      for (const link of ['Go there', 'New window', 'New window alone']) {
        expect((await grid(TASK, `${own.origin}/links`, { do: 'click', on: `text="${link}"` })).text).toMatch(/1\. 1280x800: .*tab_grid asks nobody/)
      }
      expect(browsers.consents.cards()).toEqual([])
    })

    it('presses and sends nothing on a foreign site, allowed or not', async () => {
      rules = { own: [], allowed: [siteOf(foreign.origin)] }
      for (const on of ['#pay', '#bare']) expect((await grid(TASK, `${foreign.origin}/shop`, { do: 'click', on })).text).toMatch(/2\. 1280x800 dark: .*tab_grid asks nobody/)
      expect(posts).toEqual([])
      expect(browsers.consents.cards()).toEqual([])
    })
  })

  describe('with the question about foreign sites off', () => {
    beforeEach(() => void (asks.open = false))
    const none = () => expect(browsers.consents.cards()).toEqual([])
    const port = () => new URL(foreign.origin).port

    it('opens one by a call, a redirect, a link and in a new window', async () => {
      expect(await browsers.open(TASK, 'main', `${foreign.origin}/`)).toContain('heading "Foreign"')
      expect(await browsers.open(TASK, 'main', `${own.origin}/away`)).toContain('heading "Foreign"')
      await browsers.open(TASK, 'main', `${own.origin}/links`)
      expect((await act(TASK, { do: 'click', on: 'text="New window"' })).text).toContain('the page opened a new tab: popup-1')
      expect(await browsers.look(TASK, 'popup-1', {})).toContain('heading "Foreign"')
      expect((await act(TASK, { do: 'click', on: 'text="New window alone"' })).text).toContain('popup-2')
      expect((await act(TASK, { do: 'click', on: 'text=Go there' })).text).toContain('heading "Foreign"')
      none()
    })

    it('still asks for a button of the list and for what is sent to the site of the page', async () => {
      await browsers.open(TASK, 'main', `${foreign.origin}/shop`)
      const pay = act(TASK, { do: 'click', on: '#pay' })
      expect(await answer('deny')).toMatchObject({ kind: 'press', label: 'Pay now' })
      expect((await pay).failed).toBe(true)
      const bare = act(TASK, { do: 'click', on: '#bare' })
      expect(await answer('deny')).toMatchObject({ kind: 'send', method: 'POST' })
      expect((await bare).text).toContain('the person declined sending')
      const form = act(TASK, { do: 'type', on: '#name', text: 'John' }, { do: 'press', on: '#name', text: 'Enter' })
      expect((await answer('once')).kind).toBe('send')
      expect((await form).text).toContain('heading "Ordered"')
      expect(posts).toEqual(['/ordered'])
    })

    it('asks nothing for what a page sends in the background to a third site', async () => {
      await browsers.open(TASK, 'main', `${foreign.origin}/calls?${encodeURIComponent(`http://localhost:${new URL(third.origin).port}/count`)}`)
      expect((await act(TASK, { do: 'click', on: '#call' })).text).toContain('called')
      expect(posts).toEqual(['third POST'])
      none()
    })

    it('takes another name of the same site for the site itself', async () => {
      await browsers.open(TASK, 'main', `http://web.example.localhost:${port()}/calls?${encodeURIComponent(`http://rest.example.localhost:${port()}/bare`)}`)
      const pressed = act(TASK, { do: 'click', on: '#call' })
      expect(await answer('deny')).toMatchObject({ kind: 'send', site: `rest.example.localhost:${port()}` })
      expect((await pressed).text).toContain('the person declined sending')
      expect(posts).toEqual([])
    })

    it("asks for what a press inside a frame of another site sends to the frame's own", async () => {
      const inside = `http://pay.shop.localhost:${port()}/calls?${encodeURIComponent(`http://api.shop.localhost:${port()}/bare`)}`
      await browsers.open(TASK, 'main', `http://web.example.localhost:${port()}/framed?${encodeURIComponent(inside)}`)
      const [on] = /\S+(?= button "More")/.exec(await browsers.look(TASK, 'main', { find: 'More' }))!
      const pressed = act(TASK, { do: 'click', on })
      expect(await answer('deny')).toMatchObject({ kind: 'send', address: `http://api.shop.localhost:${port()}/bare` })
      expect((await pressed).failed).toBe(true)
      expect(posts).toEqual([])
    })

    it('asks before a form of an own page sends to a foreign site', async () => {
      await browsers.open(TASK, 'main', `${own.origin}/hands`)
      const pressed = act(TASK, { do: 'click', on: 'text=Go on' })
      expect(await answer('once')).toMatchObject({ kind: 'send', method: 'POST', site: siteOf(foreign.origin) })
      expect((await pressed).text).toContain('heading "Ordered"')
      expect(posts).toEqual(['/ordered'])
    })

    it('opens one unattended too, and refuses what sends', async () => {
      unattended = true
      expect(await browsers.open(TASK, 'main', `${foreign.origin}/shop`)).toContain('heading "Shop"')
      expect((await act(TASK, { do: 'click', on: '#pay' })).text).toContain('the chain runs unattended')
      expect((await act(TASK, { do: 'click', on: '#bare' })).text).toContain('the chain runs unattended')
      expect(posts).toEqual([])
      none()
    })

    it('opens one in a grid, which still sends nothing there', async () => {
      const grid = (url: string, ...steps: unknown[]) => browsers.grid(TASK, { url, cases: casesOf([{}]), steps: steps.length === 0 ? [] : stepsOf(steps) })
      for (const from of [foreign, own]) expect((await grid(`${from.origin}/${from === own ? 'away' : ''}`)).text).toContain('no errors')
      for (const on of ['#pay', '#bare']) expect((await grid(`${foreign.origin}/shop`, { do: 'click', on })).text).toContain('tab_grid asks nobody')
      expect(posts).toEqual([])
      none()
    })

    it('ignores the sites allowed to the project', async () => {
      rules = { own: [], allowed: [siteOf(foreign.origin)] }
      await browsers.open(TASK, 'main', `${own.origin}/hands`)
      const pressed = act(TASK, { do: 'click', on: 'text=Go on' })
      expect((await answer('deny')).kind).toBe('send')
      expect((await pressed).failed).toBe(true)
    })

    it('asks again in an open tab as soon as it is on, and stops as soon as it is off', async () => {
      await browsers.open(TASK, 'main', `${foreign.origin}/`)
      asks.open = true
      const next = act(TASK, { do: 'click', on: 'text=Next page' })
      expect((await answer('deny')).kind).toBe('open')
      expect((await next).failed).toBe(true)
      asks.open = false
      expect((await act(TASK, { do: 'click', on: 'text=Next page' })).text).toContain('heading "Next"')
      none()
    })
  })

  describe('with a question off', () => {
    const none = () => expect(browsers.consents.cards()).toEqual([])
    const grid = (url: string, ...steps: unknown[]) => browsers.grid(TASK, { url, cases: casesOf([{}]), steps: stepsOf(steps) })

    it('about the buttons, one is pressed and what it sends goes, and a button without a word still asks', async () => {
      asks = { ...asks, open: false, press: false }
      await browsers.open(TASK, 'main', `${foreign.origin}/shop`)
      expect((await act(TASK, { do: 'click', on: '#pay' })).text).toContain('sent /buy')
      none()
      const bare = act(TASK, { do: 'click', on: '#bare' })
      expect((await answer('deny')).kind).toBe('send')
      expect((await bare).failed).toBe(true)
      expect(posts).toEqual(['/buy'])
    })

    it('about sending, a nameless button and a form send, and a word still asks', async () => {
      asks = { ...asks, open: false, send: false }
      await browsers.open(TASK, 'main', `${foreign.origin}/shop`)
      expect((await act(TASK, { do: 'click', on: '#twice' })).text).toContain('sent /two')
      none()
      const pay = act(TASK, { do: 'click', on: '#pay' })
      expect((await answer('deny')).kind).toBe('press')
      expect((await pay).failed).toBe(true)
      await browsers.open(TASK, 'main', `${own.origin}/hands`)
      expect((await act(TASK, { do: 'click', on: 'text=Go on' })).text).toContain('heading "Ordered"')
      expect(posts).toEqual(['/one', '/two', '/ordered'])
      none()
    })

    it('about sending, a site that was not let open still gets nothing', async () => {
      asks.send = false
      await browsers.open(TASK, 'main', `${own.origin}/hands`)
      const pressed = act(TASK, { do: 'click', on: 'text=Go on' })
      expect(await answer('deny')).toMatchObject({ kind: 'open', method: 'POST' })
      expect((await pressed).failed).toBe(true)
      expect(posts).toEqual([])
    })

    it('nothing of it is refused unattended or in a grid', async () => {
      asks = { open: false, press: false, send: false, file: false }
      unattended = true
      await browsers.open(TASK, 'main', `${foreign.origin}/shop`)
      expect((await act(TASK, { do: 'click', on: '#pay' })).text).toContain('sent /buy')
      expect((await act(TASK, { do: 'click', on: '#bare' })).text).toContain('sent /bare')
      for (const on of ['#pay', '#bare']) expect((await grid(`${foreign.origin}/shop`, { do: 'click', on })).text).not.toContain('asks nobody')
      expect(posts).toEqual(['/buy', '/bare', '/buy', '/bare'])
      none()
    })

    it('applies to a tab that is open, both ways', async () => {
      await openForeign(TASK, '/shop')
      asks.press = false
      expect((await act(TASK, { do: 'click', on: '#pay' })).text).toContain('sent /buy')
      asks.press = true
      const pay = act(TASK, { do: 'click', on: '#pay' })
      await answer('deny')
      expect((await pay).failed).toBe(true)
    })
  })

  it("sends to the project's own site without a yes from a foreign page too", async () => {
    asks.open = false
    const { port } = new URL(foreign.origin)
    await browsers.open(TASK, 'main', `http://web.example.localhost:${port}/calls?${encodeURIComponent(`http://rest.example.localhost:${port}/bare`)}`)
    rules = { own: [`rest.example.localhost:${port}`], allowed: [] }
    expect((await act(TASK, { do: 'click', on: '#call' })).text).toContain('called')
    expect(posts).toEqual(['/bare'])
    expect(browsers.consents.cards()).toEqual([])
  })

  it('tells the addresses where each page came from, one of a grid too, and nothing of what the pages load', async () => {
    await browsers.close()
    const met: string[] = []
    browsers = make({ addresses: { placeOf: async () => 'free', met: (url, ip) => void met.push(`${new URL(url).pathname} ${ip}`) } })
    await browsers.open(TASK, 'main', `${foreign.origin}/loads`)
    await vi.waitFor(() => expect(posts).toEqual(['/beacon']))
    await browsers.grid(TASK, { url: `${own.origin}/`, cases: casesOf([{}]), steps: [] })
    await vi.waitFor(() => expect([...new Set(met)]).toEqual(['/loads 127.0.0.1', '/ 127.0.0.1']))
  })

  it('asks for what starts a movement', async () => {
    await openForeign(TASK, '/shop')
    const take = () => browsers.motion(TASK, 'main', { start: stepsOf({ do: 'click', on: '#pay' })[0], again: undefined, on: undefined, ms: 100 })
    const denied = take().catch((error: Error) => error.message)
    await answer('deny')
    expect(await denied).toContain('the person declined pressing')
    const taken = take()
    await answer('once')
    expect((await taken).text).toContain('the pictures')
    expect(posts).toEqual(['/buy'])
  })

  describe('a long wait', () => {
    beforeEach(async () => {
      await browsers.close()
      browsers = make({ consentWaitMs: 300 })
    })

    it('is told, and the same call made again gets the answer', async () => {
      const address = `${foreign.origin}/shop`
      await expect(browsers.open(TASK, 'main', address)).rejects.toThrow('Still waiting')
      await expect(browsers.open(TASK, 'main', address)).rejects.toThrow('Still waiting')
      await answer('once')
      expect(await browsers.open(TASK, 'main', address)).toContain('heading "Shop"')
      await expect(act(TASK, { do: 'click', on: '#pay' })).rejects.toThrow('Still waiting')
      await answer('once')
      await vi.waitFor(() => expect(posts).toEqual(['/buy']))
      expect((await act(TASK, { do: 'click', on: '#pay' })).text).toContain('sent /buy')
      expect(posts).toEqual(['/buy'])
    })

    it('for a person who drives the tab ends in the same words, and the step is done once they are', async () => {
      await browsers.open(TASK, 'main', `${own.origin}/send`)
      const channel = await browsers.watch(TASK, 'main', WATCHED)
      channel.input([WHEEL])
      await expect(act(TASK, { do: 'click', on: 'text=Delete' })).rejects.toThrow('be done in this tab themselves')
      let text = ''
      await vi.waitFor(async () => void ({ text } = await act(TASK, { do: 'click', on: 'text=Delete' })), 6_000)
      expect(text).toContain('the person in this tab meanwhile: scrolled')
      await vi.waitFor(async () => expect((await browsers.list(TASK))[0]).toContain('Saved'), 5_000)
      channel.close()
    })

    it('gives its answer to another call, whose own steps are not done', async () => {
      await browsers.open(TASK, 'main', `${own.origin}/links`)
      await expect(act(TASK, { do: 'click', on: 'text=Go there' })).rejects.toThrow('Still waiting')
      await answer('once')
      await expect(act(TASK, { do: 'reload' })).rejects.toMatchObject({
        message: expect.stringContaining('This call was not done'),
        said: expect.stringContaining('heading "Foreign"'),
      })
      expect((await act(TASK, { do: 'click', on: 'text=Next page' })).text).toContain('heading "Next"')
    })

    it('ends with the tab: closed by the session, or with the session itself, and not as an idle one', async () => {
      await expect(browsers.open(TASK, 'main', `${foreign.origin}/`)).rejects.toThrow('Still waiting')
      now += IDLE_MS + 1
      await browsers.sweep()
      expect(browsers.consents.cards()).toHaveLength(1)
      await browsers.closeTab(TASK, 'main')
      expect(browsers.consents.cards()).toEqual([])
      await expect(browsers.open(TASK, 'main', `${foreign.origin}/`)).rejects.toThrow('Still waiting')
      live = new Set()
      await browsers.sweep()
      await browsers.sweep()
      expect(browsers.consents.cards()).toEqual([])
    })
  })

  it('does not hold a closing of its tab or of the service, nor a sign-out', async () => {
    const first = browsers.open(TASK, 'main', `${foreign.origin}/`).catch((error: Error) => error.message)
    await card()
    await browsers.closeTab(TASK, 'main')
    expect(await first).toContain('did not open')
    const second = browsers.open(TASK, 'main', `${foreign.origin}/`).catch((error: Error) => error.message)
    await card()
    await browsers.signOut('p1', { keep: [] })
    await browsers.close()
    expect(await second).toContain('closed its browser in the middle of this call')
    expect(browsers.consents.cards()).toEqual([])
  })
})
