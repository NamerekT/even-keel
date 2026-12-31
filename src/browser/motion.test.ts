import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser, BrowserContext } from 'playwright-core'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { boundsOf, launchEngine, site, testEngine, type Site } from './engine.fixture.js'
import { Hidden } from './hidden.js'
import { at, finish, HOLD, record, RELEASE, type Seen } from './motion-page.js'
import { stepsOf } from './steps.js'
import { Tab } from './tab.js'

const engine = testEngine()

/** Longer than the movements by enough for a slow machine, which begins them late: what is still going is not finished. */
const ROOM_MS = 1_500
/** The page's own scripts, which have a file, said to have held a frame long enough to be seen; how many frames were missed is up to the machine. */
const blamed = (text: string) => [...text.matchAll(/, (\d+) ms in [^;()\n]+ \([^)]+\)/g)].map(([, ms]) => Number(ms)).filter((ms) => ms >= 50)

const BOX = '#box { width: 120px; height: 80px; background: #e33; }'
const PAGES = {
  '/smooth': `<title>Smooth</title><style>${BOX} #box { transition: transform .4s linear } #box.on { transform: translateX(200px) }</style>
    <button onclick="box.classList.toggle('on')">Go</button><div id="box"></div><p>Below</p>`,
  '/jerk': `<title>Jerk</title><style>${BOX} @keyframes slide { 60% { transform: translateX(300px) } to { transform: translateX(200px) } } #box.on { animation: slide .6s linear forwards }</style>
    <button onclick="go()">Go</button><div id="box"></div><p id="below">Below</p>
    <script>function hold() { const end = performance.now() + 180; while (performance.now() < end); box.insertAdjacentHTML('afterend', '<div style="height:40px"></div>') }
    function go() { box.classList.add('on'); setTimeout(hold, 200) }</script>`,
  '/script': `<title>Script</title><style>${BOX} #box { position: absolute; top: 60px; left: 0 }</style><button onclick="go()">Go</button><div id="box"></div>
    <script>function go() { const from = performance.now(); const step = () => { const part = Math.min((performance.now() - from) / 500, 1); box.style.left = part * 300 + 'px'; if (part < 1) requestAnimationFrame(step) }; step() }</script>`,
  '/endless': `<title>Endless</title><style>${BOX} @keyframes spin { to { transform: rotate(360deg) } } #box { animation: spin .5s linear infinite } @keyframes long { to { opacity: .2 } } p.on { animation: long 4s }</style>
    <div id="box"></div><button onclick="late.classList.add('on')">Go</button><p id="late">Late</p>`,
  '/goes': `<title>Goes</title><style>${BOX} @keyframes out { to { opacity: 0 } } #box.on { animation: out .3s forwards }</style>
    <button onclick="box.classList.add('on'); box.onanimationend = () => { ended.textContent += 'x'; box.remove() }">Go</button><div id="box"></div><p id="ended"></p>`,
  '/ends': `<title>Ends</title><style>${BOX} @keyframes out { to { opacity: .1 } } #box.on { animation: out .2s }</style>
    <button onclick="box.classList.add('on')">Go</button><div id="box"></div><p id="ended"></p><script>box.onanimationend = () => { ended.textContent += 'x' }</script>`,
  '/eval': `<title>Eval</title><style>${BOX} @keyframes spin { to { transform: rotate(360deg) } } #box { animation: spin .5s linear infinite }</style><div id="box"></div>
    <script>eval("setTimeout(function busy() { const end = performance.now() + 120; while (performance.now() < end); }, 300)")</script>`,
  '/shows': `<title>Shows</title><style>${BOX}</style><input id="p" type="password" value="hunter2-old"><button onclick="p.type = 'text'; box.className = p.value; box.animate([{ opacity: 0 }, {}], 200)">Go</button><div id="box"></div>`,
  // Each field is looked at once it is shown: before the reveal the browser draws it as dots by itself.
  '/appears': `<title>Appears</title><button onclick="go()">Go</button><input id="marked" value="hunter2-marked"><div id="box"></div>
    <script>window.drawn = {}
    const look = (name, field) => { drawn[name] = getComputedStyle(field).webkitTextSecurity }
    const field = (root) => { root.innerHTML = '<input type="password" value="hunter2-new">'; return root.firstChild }
    const add = () => box.appendChild(document.createElement('div'))
    function go() {
      marked.setAttribute('data-even-keel-password', '')
      const later = field(add())
      const atOnce = field(add()); atOnce.type = 'text'
      const inShadow = add(); inShadow.attachShadow({ mode: 'open' })
      const ready = field(inShadow.shadowRoot)
      const host = add()
      let attached
      setTimeout(() => { attached = field(host.attachShadow({ mode: 'open' })) }, 50)
      setTimeout(() => { for (const each of [later, ready, attached]) each.type = 'text' }, 350)
      setTimeout(() => { for (const [name, each] of Object.entries({ marked, later, atOnce, ready, attached })) look(name, each) }, 400)
    }</script>`,
  '/opens-shown': `<title>Opens shown</title><input id="p" type="password" value="hunter2-old"><script>p.type = 'text'
    setTimeout(() => { window.drawn = getComputedStyle(p).webkitTextSecurity }, 100)</script>`,
  '/own-globals': `<title>Globals</title><style>${BOX}</style><input id="p" type="password" value="hunter2-old"><button onclick="window.covered = document.adoptedStyleSheets.length; p.type = 'text'; box.animate([{ opacity: 0 }, {}], 200)">Go</button><div id="box"></div>
    <script>window.CSSStyleSheet = undefined</script>`,
  '/taken': `<title>Taken</title><style>${BOX} @keyframes out { to { opacity: .1 } } #box.on { animation: out .3s forwards }</style>
    <button onclick="box.classList.add('on')">Go</button><div id="box"></div>
    <script>window.Symbol = window.Set = window.Animation = window.KeyframeEffect = undefined</script>`,
}

describe.skipIf(engine === undefined)('Tab.motion', { retry: 2, timeout: 20_000 }, () => {
  let browser: Browser
  let context: BrowserContext
  let local: Site
  let tab: Tab
  const go = (over: Partial<Parameters<Tab['motion']>[0]> = {}) => tab.motion({ start: stepsOf({ do: 'click', on: 'text=Go' })[0], again: undefined, on: undefined, ms: 700, ...over })
  /** A look by eye: `SHEETS=1 npx vitest run src/browser/motion.test.ts`. */
  const keep = (name: string, picture: Buffer | undefined) => {
    if (!process.env.SHEETS || picture === undefined) return
    mkdirSync('.temp/sheets', { recursive: true })
    writeFileSync(join('.temp/sheets', `${name}.jpg`), picture)
  }

  beforeAll(async () => {
    local = await site(PAGES)
    browser = await launchEngine(engine!)
  })
  afterAll(async () => {
    await browser?.close()
    await local?.close()
  })
  beforeEach(async () => {
    context = await browser.newContext({ viewport: { width: 1000, height: 600 } })
    tab = new Tab('main', await context.newPage(), new Hidden())
  })
  afterEach(() => context.close())

  it('claims nothing of a smooth page', async () => {
    await tab.open(`${local.origin}/smooth`)
    const { picture, text } = await go({ again: stepsOf([{ do: 'click', on: 'text=Go' }]), ms: ROOM_MS })
    keep('smooth', picture)
    const [, from, to] = /^moved: transform on div#box\.on (\d+)–(\d+) ms/.exec(text) ?? []
    expect(Math.abs(Number(to) - Number(from) - 400)).toBeLessThanOrEqual(1)
    expect(blamed(text)).toEqual([])
    expect(text).toContain('no layout shifts, every movement finished')
    expect(text).toContain('one clock')
    expect(picture!.subarray(0, 2).toString('hex')).toBe('ffd8')
    // The run was one: the box stays where the step has put it.
    expect(await tab.page.locator('#box').getAttribute('class')).toBe('on')
  })

  it('finds a script that holds a frame and what it pushed', async () => {
    await tab.open(`${local.origin}/jerk`)
    const { picture, text } = await go({ ms: ROOM_MS })
    keep('jerk', picture)
    const [, missed] = /missed frames: (\d+) of \d+; longest /.exec(text) ?? []
    // 180 ms are ten whole frames of 60 a second; the one that came late is not missed.
    expect(Number(missed)).toBeGreaterThanOrEqual(9)
    const [, gap, held] = /(\d+) ms at \d+ ms, (\d+) ms in hold \(jerk\)/.exec(text) ?? []
    expect(Number(held)).toBeGreaterThanOrEqual(180)
    expect(Number(gap)).toBeGreaterThanOrEqual(Number(held))
    expect(text).toMatch(/layout shifts: p#below "Below" by 0,\+40 px at \d+ ms/)
    expect(text).toContain('only transform, opacity and filter are animated')
    expect(text).toContain('every movement finished')
    expect(text).toContain('there was one run')
  })

  it("films a script's movement by time, in a run of its own when there is a way back", async () => {
    await tab.open(`${local.origin}/script`)
    const { picture, text } = await go({ on: '#box', again: stepsOf([{ do: 'reload' }]), ms: ROOM_MS })
    keep('script', picture)
    expect(text).toMatch(/^moved: style of div#box by script \d+–\d+ ms/)
    expect(text).toContain('in a second run, by time')
    expect(blamed(text)).toEqual([])
    expect(text).toContain('no layout shifts, every movement finished')
    expect(text).not.toContain('there was one run')
    expect(picture).toBeDefined()
  })

  it('names what has no end and what still runs', async () => {
    await tab.open(`${local.origin}/endless`)
    const { text } = await go({ ms: 400 })
    // The loader ran before the step: it is not what the step moved.
    expect(text).toMatch(/not finished: long on p#late\.on still runs after [4-9]\d\d ms, at \d+ %/)
    expect(text).not.toContain('spin')
    const { picture, text: running } = await go({ start: undefined, ms: 600, on: '#box' })
    keep('endless', picture)
    expect(running).toContain('spin on div#box has no end')
  })

  it('shows what is gone at the end from what the page drew', async () => {
    await tab.open(`${local.origin}/goes`)
    const { picture, text } = await go({ on: '#box' })
    keep('goes', picture)
    expect(text).toContain('out on div#box')
    expect(text).toContain('what the page drew, by time')
    expect(picture).toBeDefined()
  })

  // As a tab of the desktop app on such a screen: an emulated scale would leave the screencast at CSS pixels.
  it.each([['one clock', '/smooth'], ['what the page drew', '/goes']])('shows the far corner of a screen scaled above 100 %%: %s', async (way, path) => {
    const scaled = await launchEngine(engine!, { args: ['--force-device-scale-factor=1.25', '--window-size=1000,700'] })
    try {
      tab = new Tab('main', await (await scaled.newContext({ viewport: null })).newPage(), new Hidden())
      await tab.open(`${local.origin}${path}`)
      await tab.page.evaluate(`document.body.insertAdjacentHTML('beforeend', '<i style="position:fixed;right:0;bottom:0;width:60px;height:60px;background:#00f"></i>')`)
      const { picture, text } = await go()
      keep(`scaled${path.replace('/', '-')}`, picture)
      expect(text).toContain(way)
      expect((await boundsOf(browser, picture!, [[0, 0, 255]]))[0]).toBeDefined()
    } finally {
      await scaled.close()
    }
  })

  it('does not tell the page of an end once more', async () => {
    await tab.open(`${local.origin}/ends`)
    expect((await go({ on: '#box' })).text).toContain('one clock')
    await tab.page.waitForTimeout(300)
    expect(await tab.page.locator('#ended').textContent()).toBe('x')
    expect(await tab.page.evaluate('document.getAnimations().length')).toBe(0)
  })

  it('shows what comes later as it was before, and puts the page back', async () => {
    await tab.open(`${local.origin}/jerk`)
    const left = () => tab.page.evaluate<number>('box.getBoundingClientRect().left')
    await tab.page.evaluate(record(false))
    await tab.page.click('text=Go')
    const { zero } = await tab.page.evaluate<Seen>(finish(ROOM_MS))
    expect(await left()).toBe(208)
    await tab.page.evaluate(HOLD)
    await tab.page.evaluate(at(zero - 50))
    expect(await left()).toBe(8)
    await tab.page.evaluate(RELEASE)
    expect(await left()).toBe(208)
  })

  it('watches the movement of a page that opens', async () => {
    await tab.open(`${local.origin}/endless`)
    const { picture, text } = await go({ start: stepsOf({ do: 'reload' })[0], on: '#box', ms: 500 })
    expect(text).toContain('spin on div#box has no end')
    expect(text).not.toContain('there was one run')
    expect(picture).toBeDefined()
  })

  it("blames the page's script without a file, never the recorder", async () => {
    await tab.open(`${local.origin}/eval`)
    const cdp = await tab.page.context().newCDPSession(tab.page)
    // At full speed the recorder's callbacks are too short to be reported at all.
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 40 })
    // The page's inline script, named by its address, is long enough on a slow machine only.
    const held = async () => new Set((await tab.page.evaluate<Seen>(finish(ROOM_MS))).long.flatMap(({ script }) => (script === undefined ? [] : [script.replace(/^\d+ ms in /, '')])).filter((each) => !each.startsWith(local.origin)))
    await tab.page.evaluate(record(true))
    await tab.page.mouse.move(50, 60)
    // The page's timer may still be ahead at the start of this run.
    expect([...(await held())].filter((each) => each !== 'busy')).toEqual([])
    await cdp.send('Page.enable')
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: record(true) })
    await tab.page.reload()
    expect(await held()).toEqual(new Set(['busy']))
  })

  it('hides a password in its words, and takes its cover off', async () => {
    await tab.open(`${local.origin}/shows`)
    const { picture, text } = await go()
    keep('shows', picture)
    expect(text).not.toContain('hunter2')
    expect(await tab.page.evaluate("document.adoptedStyleSheets.length + document.querySelectorAll('[data-even-keel-covered]').length")).toBe(0)
  })

  it('covers a password that appears or is marked during the recording, after it is shown too (BTN-2735)', async () => {
    await tab.open(`${local.origin}/appears`)
    await go()
    expect(await tab.page.evaluate('window.drawn')).toEqual({ marked: 'disc', later: 'disc', atOnce: 'disc', ready: 'disc', attached: 'disc' })
    expect(await tab.page.evaluate("document.adoptedStyleSheets.length + document.querySelector('div div:last-child').shadowRoot.adoptedStyleSheets.length")).toBe(0)
  })

  it('covers a password a page shows by itself while it opens under the recording (BTN-2735)', async () => {
    await tab.open(`${local.origin}/opens-shown`)
    await go({ start: stepsOf({ do: 'reload' })[0], ms: 500 })
    expect(await tab.page.evaluate('window.drawn')).toBe('disc')
  })

  it('covers a password on a page that took the name of a built-in the cover needs', async () => {
    await tab.open(`${local.origin}/own-globals`)
    await go()
    expect(await tab.page.evaluate('[window.covered, document.adoptedStyleSheets.length]')).toEqual([1, 0])
  })

  it('measures a page that took the names of built-ins', async () => {
    await tab.open(`${local.origin}/taken`)
    const { picture, text } = await go({ ms: ROOM_MS })
    keep('taken', picture)
    expect(text).toContain('out on div#box')
    expect(text).toContain('one clock')
    expect(picture).toBeDefined()
  })

  it('says in words what could not be done', async () => {
    await tab.open(`${local.origin}/smooth`)
    tab = new Tab('main', tab.page, new Hidden(), { stepMs: 300, snapshotMs: 5_000, settleMs: 300, documentMs: 300, actMs: 10_000 })
    await expect(go({ start: stepsOf({ do: 'click', on: '#none' })[0] })).rejects.toThrow('the start (click #none) failed: the element was not found in time')
    expect(await go({ on: '#none' })).toMatchObject({ picture: undefined, text: expect.stringContaining('no pictures: #none was not on the page') })
    await tab.open(`${local.origin}/script`)
    expect((await go({ again: stepsOf([{ do: 'click', on: '#none' }]) })).text).toMatch(/no pictures: the way back stopped at step 1/)
  })
})
