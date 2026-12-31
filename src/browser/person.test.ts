import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { QUIET_MS } from './drive.js'
import { ALL_FREE, site, testEngine, type Site } from './engine.fixture.js'
import { Browsers, type Caller } from './host.js'
import type { PageState, TabChannel, TabInput } from './live.js'
import { stepsOf } from './steps.js'

const engine = testEngine()
const ONE: Caller = { project: 'p1', task: 'ABC-1' }

const PAGE = `<title>Shop</title><style>body{margin:0;height:3000px}body>*{margin:0;position:absolute;left:20px;width:200px;height:30px}</style>
<button style="top:20px" onclick="n.textContent = 'cart ' + ++count">Add to cart</button>
<label style="top:60px">Name <input id="name"></label>
<label style="top:100px">Password <input id="pw" type="password"></label>
<button style="top:140px" onclick="n.textContent = 'said ' + pw.value">Tell</button>
<p id="n" style="top:180px"></p><p style="top:220px">Some words here</p><label style="top:260px">Key <input style="-webkit-text-security: disc"></label><script>let count = 0</script>`

const press = (x: number, y: number): TabInput[] => [{ kind: 'mouse', type: 'move', x, y }, { kind: 'mouse', type: 'down', x, y, clicks: 1 }, { kind: 'mouse', type: 'up', x, y, clicks: 1 }]
const type = (text: string): TabInput[] =>
  [...text].flatMap((key): TabInput[] => [{ kind: 'key', type: 'down', key, code: '', keyCode: 0, text: key }, { kind: 'key', type: 'up', key, code: '', keyCode: 0 }])
const [ADD, NAME, PASSWORD, TELL, WORDS, KEY] = [press(60, 35), press(160, 70), press(160, 110), press(60, 155), press(60, 235), press(120, 270)]

describe.skipIf(engine === undefined)('the person in a tab', { timeout: 30_000 }, () => {
  let local: Site
  let dir: string
  let browsers: Browsers
  let states: PageState[]
  let channel: TabChannel
  let place: 'free' | 'foreign' | 'closed'
  const last = () => states.at(-1)!
  const saw = (state: Partial<PageState>) => vi.waitFor(() => expect(last()).toMatchObject(state), 5_000)
  const act = (...steps: unknown[]) => browsers.act(ONE, 'main', stepsOf(steps))
  /** Not by `find`: an answer that nothing matches repeats what was asked for. */
  const sees = (text: string) => vi.waitFor(async () => expect(await browsers.look(ONE, 'main', {})).toContain(text), 4_000)

  beforeAll(async () => {
    local = await site({ '/': PAGE, '/next': '<title>Next</title><h1>Next</h1>' })
  })
  afterAll(() => local.close())
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'even-keel-person-'))
    states = []
    place = 'free'
    browsers = new Browsers({
      ...ALL_FREE,
      addresses: { placeOf: async () => place },
      dir,
      env: () => process.env,
      live: () => new Set(['ABC-1']),
      log: () => {},
      onChange: () => {},
      engine: { ready: async () => engine!, want: () => {}, problem: () => undefined, installed: () => engine, close: async () => {} },
    })
    await browsers.open(ONE, 'main', `${local.origin}/`)
    channel = await browsers.watch(ONE, 'main', { frame: async () => {}, files: () => {}, page: (state) => void states.push(state), ended: () => {} })
  })
  afterEach(async () => {
    await browsers.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })

  it('tells what the tab is at once, and each change', async () => {
    expect(last()).toMatchObject({ url: `${local.origin}/`, title: 'Shop', label: null, back: false, forward: false, waits: false, failed: null })
    channel.input([{ kind: 'url', url: `${local.origin}/next` }])
    await saw({ url: `${local.origin}/next`, title: 'Next', loading: false, driver: 'person', back: true })
    channel.input([{ kind: 'go', to: 'back' }])
    await saw({ title: 'Shop', forward: true })
    channel.input([{ kind: 'name', name: 'Stand 2' }])
    await saw({ label: 'Stand 2' })
    expect(await browsers.list(ONE)).toEqual([`main (the person calls it "Stand 2"): ${local.origin}/ "Shop"`])
  })

  it("holds the agent's step back until the person is done, then says what they did", async () => {
    channel.input([...ADD, ...ADD, ...NAME, ...type('Ann'), { kind: 'wheel', x: 600, y: 300, dx: 0, dy: 50 }, { kind: 'size', width: 836, height: 641 }])
    const since = Date.now()
    const { text } = await act({ do: 'scroll', text: 'top' })
    expect(Date.now() - since).toBeGreaterThan(QUIET_MS - 300)
    expect(states.some(({ driver, waits }) => driver === 'person' && waits)).toBe(true)
    expect(text).toContain('the person in this tab meanwhile: pressed "Add to cart" (2 times); pressed "Name"; typed in "Name"; scrolled; the page is now 836×641, as wide as their panel')
    expect(text).toContain('cart 2')
    expect((await act({ do: 'scroll', text: 'top' })).text).not.toContain('meanwhile')
  })

  it('is not held back by a mouse that only moves', async () => {
    channel.input([{ kind: 'mouse', type: 'move', x: 60, y: 35 }])
    const since = Date.now()
    expect((await act({ do: 'scroll', text: 'top' })).text).not.toContain('meanwhile')
    expect(Date.now() - since).toBeLessThan(QUIET_MS)
  })

  it('never repeats a password they typed, on the page either', async () => {
    channel.input([...PASSWORD, ...type('hunter2-new'), ...TELL])
    const { text } = await act({ do: 'scroll', text: 'top' })
    expect(text).toContain('typed in "Password"; pressed "Tell"')
    expect(text).toContain('said •••')
    expect(text).not.toContain('hunter2')
  })

  it('tells of it beside a picture too', async () => {
    channel.input(ADD)
    await sees('cart 1')
    channel.input(WORDS)
    // Told once, so every try counts.
    const told: string[] = []
    await vi.waitFor(async () => {
      told.push(...((await browsers.shot(ONE, 'main', {})).person ?? []))
      expect(told).toEqual(['the person in this tab meanwhile: pressed "Some words here"'])
    }, 4_000)
  })

  it('gives the selected text for a copy, never a password', async () => {
    channel.input([...NAME, ...type('Ann'), { kind: 'key', type: 'down', key: 'a', code: 'KeyA', keyCode: 65, primary: true }, { kind: 'key', type: 'up', key: 'a', code: 'KeyA', keyCode: 65, primary: true }])
    await saw({ selection: 'Ann' })
    channel.input([...PASSWORD, ...type('secret-word'), { kind: 'key', type: 'down', key: 'a', code: 'KeyA', keyCode: 65, primary: true }, { kind: 'key', type: 'up', key: 'a', code: 'KeyA', keyCode: 65, primary: true }])
    await saw({ selection: '' })
    channel.input([...NAME, { kind: 'key', type: 'down', key: 'a', code: 'KeyA', keyCode: 65, primary: true }])
    await saw({ selection: 'Ann' })
    // A field the page draws as dots by its style alone (BTN-2718).
    channel.input([...KEY, ...type('dotted-word'), { kind: 'key', type: 'down', key: 'a', code: 'KeyA', keyCode: 65, primary: true }, { kind: 'key', type: 'up', key: 'a', code: 'KeyA', keyCode: 65, primary: true }])
    await saw({ selection: '' })
  })

  it("shows where the agent's step presses, by the element's name", async () => {
    await act({ do: 'click', on: 'text=Add to cart' })
    const cursors = states.flatMap(({ cursor }) => (cursor === null ? [] : [cursor]))
    expect(cursors[0]).toMatchObject({ x: 120, y: 35, act: 'click', name: 'Add to cart', n: 0 })
    expect(cursors.at(-1)).toMatchObject({ n: 1 })
    expect(last().driver).toBe('agent')
  })

  it("opens the person's own address on a foreign site without a question, and says why one did not open", async () => {
    place = 'foreign'
    channel.input([{ kind: 'url', url: `${local.origin}/next` }])
    await saw({ title: 'Next' })
    expect(browsers.consents.cards()).toEqual([])
    place = 'closed'
    channel.input([{ kind: 'url', url: `${local.origin}/` }])
    await saw({ failed: { code: 'browser.addressClosed', params: { address: `${local.origin}/` } } })
    channel.input([{ kind: 'url', url: 'file:///etc/hosts' }])
    await saw({ failed: { code: 'browser.badAddress', params: { address: 'file:///etc/hosts' } } })
  })

  it('opens a tab for the person, empty or on an address, and one that is gone anew', async () => {
    expect(await browsers.openFor({ ...ONE, name: '' }, null)).toBe('tab')
    expect(await browsers.openFor({ ...ONE, name: '' }, `${local.origin}/next`)).toBe('tab-2')
    await vi.waitFor(async () => expect(await browsers.list(ONE)).toContain(`tab-2: ${local.origin}/next "Next"`), 5_000)
    await browsers.closeTab(ONE, 'tab-2')
    expect(await browsers.openFor({ ...ONE, name: 'tab-2' }, `${local.origin}/`)).toBe('tab-2')
    await vi.waitFor(async () => expect(await browsers.list(ONE)).toContain(`tab-2: ${local.origin}/ "Shop"`), 5_000)
  })
})
