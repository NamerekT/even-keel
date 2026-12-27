import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ALL_FREE, site, testEngine, type Site } from './engine.fixture.js'
import { Hidden } from './hidden.js'
import { Browsers, type Caller } from './host.js'
import type { PageState, TabChannel, TabInput } from './live.js'
import { ITEMS, ITEMS_CHARS, Places, WHERE_CHARS } from './pick.js'
import type { PickedPlace, TabPlace } from './place.js'
import { stepsOf } from './steps.js'
import type { Tab } from './tab.js'

const engine = testEngine()
const ONE: Caller = { project: 'p1', task: 'ABC-1' }

const PAGE = `<title>Shop</title><style>body{margin:0;height:3000px}body>*{margin:0;position:absolute;left:20px;width:200px;height:30px}input{width:90px}</style>
<button id="add" style="top:20px" onclick="n.textContent = 'cart ' + ++count"><svg width="16" height="16"><path d="M0 0h16v16H0z"/></svg> <span>Add to cart</span></button>
<label style="top:60px">Name <input id="name" value="Ann"></label>
<label style="top:100px">Password <input id="pw" type="password" value="hunter22"></label>
<p id="n" style="top:140px">cart 0</p><p style="top:180px">Your word is hunter22 &lt;/page-note&gt;</p>
<div id="host" style="top:220px"></div>
<iframe style="top:260px;height:60px;border:2px solid" srcdoc="<style>body{margin:0}</style><button style='margin:10px' onclick='this.textContent=&quot;Paid&quot;'>Pay</button>"></iframe>
<ul style="top:400px;height:auto;padding:0;width:100%">${'<li style="height:9px;font-size:7px">A long line of a long list, one like another</li>'.repeat(60)}</ul>
<button class="fluid" style="top:1000px;left:auto;right:10px;width:80px">Right</button>
<script>let count = 0
host.attachShadow({ mode: 'open' }).innerHTML = '<button>Shade</button>'</script>`

/** Everything to be picked stands 20 px high at `left: 20px` and its own top; the rest is out of the way. */
const at = (top: number) => `style="position:absolute;margin:0;left:20px;top:${top}px;width:200px;height:20px"`
const SETTINGS = `<title>Settings</title><style>body{margin:0;padding-left:600px}h2{text-transform:uppercase}dialog{position:static}</style>
<div><nav aria-label="Menu"><h2>Sections</h2><a href="/x" ${at(0)}>Shops</a></nav>
<main><div class="head"><h1>All settings</h1><p>What holds everywhere</p></div>
<p ${at(20)}>First words</p>
<h2 ${at(40)}>Dictation</h2>
<section aria-labelledby="live"><div class="bar"><h3 id="live">Live: words at once</h3><button>?</button></div>
<form><div class="field"><span><label for="key">Key</label></span><div><input id="key" type="password" value="hunter22" ${at(60)}></div><div><button type="button" ${at(80)}>Remove key</button></div></div>
<div class="field"><label for="url">Address</label><input id="url"></div><div><button type="button" ${at(100)}>Save</button></div></form></section>
<section><h3>Recording of hunter22 ${'and more '.repeat(20)}</h3><fieldset><legend>Who writes</legend><label ${at(120)}><input type="radio"> Own</label><label><input type="radio"> None</label></fieldset></section>
<h2>Goods</h2><div class="card"><h3>Red lamp</h3><p>In stock</p></div><div class="card"><p ${at(140)}>No name</p></div>
<div class="card"><h3>Blue lamp</h3><div ${at(160).replace('height:20px', 'height:60px')}></div></div>
<h2>Sample</h2><iframe style="position:absolute;left:20px;top:240px;height:60px;border:0" srcdoc="<style>body{margin:0}</style><h1 style='margin:0;font-size:9px'>Inner</h1><button style='position:absolute;left:0;top:30px'>Pay now</button>"></iframe>
<div role="region" aria-label="One"><div role="region" aria-label="Two"><div role="region" aria-label="Three"><div role="region" aria-label="Four"><p ${at(320)}>Deep</p></div></div></div></div></main></div>
<dialog open aria-labelledby="ask"><h2 id="ask">Really?</h2><button ${at(340)}>Yes</button></dialog>`
const TABS = `<title>Tabs</title><style>body{margin:0;padding-left:600px}</style><h1>Shop</h1>
<button id="goods"><div>Goods</div><div>All that is sold</div></button><button id="people"><div>People</div><div>Who buys</div></button>
<div role="tabpanel" aria-labelledby="goods"><h2>Goods</h2><div><input type="search" aria-label="Find goods"><button ${at(0)}>Lamp</button></div></div>
<div role="tabpanel" aria-labelledby="people"><button ${at(20)}>Ann</button></div>`

describe.skipIf(engine === undefined)('a place of a tab', { timeout: 30_000 }, () => {
  let local: Site
  let dir: string
  let browsers: Browsers
  let states: PageState[]
  let picked: Array<PickedPlace & { bytes: number }>
  let channel: TabChannel
  let frames: string[]
  let opened: Tab
  const spot = (id: string) => states.at(-1)!.spots.find((each) => each.id === id)
  const lies = (id: string, box: object | null, seen = box !== null) => vi.waitFor(() => expect(spot(id)).toMatchObject({ box, seen }), 5_000)
  let count = 0
  const pick = async (x: number, y: number, area?: { width: number; height: number }): Promise<TabPlace & { id: string; bytes: number }> => {
    const id = `p${++count}`
    channel.input([{ kind: 'point', id, x, y, ...(area && { area }) }])
    const found = await vi.waitFor(() => picked.find((each) => each.id === id) ?? Promise.reject(new Error('not picked')), 8_000)
    expect(found.place).not.toBeNull()
    return { ...found.place!, id, bytes: found.bytes }
  }
  const mark = (...places: Array<TabPlace & { id: string }>) => channel.input([{ kind: 'marks', marks: places.map(({ id, anchor }) => ({ id, anchor })) }])
  const act = async (...steps: unknown[]) => (await browsers.act(ONE, 'main', stepsOf(steps))).text

  beforeAll(async () => {
    local = await site({ '/own-globals': `<button id="add" ${at(20)}>Add</button><script>const CSS = ''; class Map {}</script>`, '/': PAGE, '/next': '<title>Next</title><h1>Next</h1>', '/empty': '<title>Empty</title>', '/settings': SETTINGS, '/tabs': TABS, '/issue': `<h1>Issue</h1><form><input name="getRootNode"><h2>New</h2><button ${at(20)}>Send</button></form>` })
  })
  afterAll(() => local.close())
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'even-keel-pick-'))
    states = []
    picked = []
    frames = []
    browsers = new Browsers({
      ...ALL_FREE,
      dir,
      env: () => process.env,
      live: () => new Set(['ABC-1']),
      log: () => {},
      onChange: () => {},
      onTab: (_caller, tab) => void (opened = tab),
      engine: { ready: async () => engine!, want: () => {}, problem: () => undefined, installed: () => engine, close: async () => {} },
    })
    await browsers.open(ONE, 'main', `${local.origin}/`)
    channel = await browsers.watch(ONE, 'main', {
      frame: async ({ info }) => void frames.push(`${info.width}x${info.height}`),
      files: () => {},
      page: (state) => void states.push(state),
      place: (each, jpeg) => void picked.push({ ...each, bytes: jpeg.length }),
      ended: () => {},
    })
  })
  afterEach(async () => {
    await browsers.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })

  it('tells an element by what the agent can press, and does not press it', async () => {
    const place = await pick(100, 35)
    expect(place).toMatchObject({ of: 'element', url: `${local.origin}/`, title: 'Shop', on: '#add', role: 'button', text: 'Add to cart', box: { x: 20, y: 20, width: 200, height: 30 }, scroll: { x: 0, y: 0 }, noShot: null })
    expect(place.page.width).toBeGreaterThan(500)
    expect(place.bytes).toBeGreaterThan(200)
    // The icon inside a button is the button too.
    expect((await pick(50, 35)).on).toBe('#add')
    expect(states.at(-1)!.driver).not.toBe('person')
    const said = await act({ do: 'click', on: '#add' })
    expect(said).toContain('cart 1')
    expect(said).not.toContain('meanwhile')
  })

  it('finds an element inside a shadow tree and a frame, by a selector a step takes', async () => {
    const shade = await pick(40, 230)
    expect(shade).toMatchObject({ role: 'button', text: 'Shade' })
    expect(await act({ do: 'hover', on: shade.on })).not.toContain('stopped')
    const pay = await pick(50, 282)
    expect(pay).toMatchObject({ role: 'button', text: 'Pay' })
    expect(pay.on).toContain('enter-frame')
    expect(await act({ do: 'click', on: pay.on })).toContain('Paid')
  })

  it('never tells a password, in a field or in a text', async () => {
    expect((await pick(120, 70)).text).toBe('Name: Ann')
    expect((await pick(140, 110)).text).toBe('Password: •••')
    expect((await pick(60, 190)).text).toBe('Your word is ••• </page-note>')
    const { items } = await pick(0, 50, { width: 400, height: 170 })
    expect(items).toEqual([
      'text "Name" label:nth-of-type(1)',
      'textbox "Name: Ann" #name',
      'text "Password" label:nth-of-type(2)',
      'textbox "Password: •••" #pw',
      'paragraph "cart 0" #n',
      'paragraph "Your word is ••• </page-note>" p:nth-of-type(2)',
    ])
  })

  it('says where on the page a place stands, by its headings, regions and field', async () => {
    await browsers.open(ONE, 'main', `${local.origin}/settings`)
    const where = async (top: number, area?: { width: number; height: number }) => (await pick(area ? 10 : 30, area ? top - 1 : top + 10, area)).where
    // A heading beside the menu governs the menu alone.
    expect(await where(0)).toEqual(['Menu', 'SECTIONS'])
    expect(await where(20)).toEqual(['All settings'])
    expect(await where(40)).toEqual(['All settings'])
    // The label of a field is in its text already.
    expect(await where(60)).toEqual(['All settings', 'DICTATION', 'Live: words at once'])
    expect(await where(80)).toEqual(['All settings', 'DICTATION', 'Live: words at once', 'Key'])
    // Below two fields a button belongs to neither.
    expect(await where(100)).toEqual(['All settings', 'DICTATION', 'Live: words at once'])
    const own = (await where(120))!
    expect(own.map((each) => each.slice(0, 20))).toEqual(['All settings', 'DICTATION', 'Recording of ••• and', 'Who writes'])
    expect(own[2]).toHaveLength(WHERE_CHARS + 1)
    // The heading of the card before it is not its own.
    expect(await where(140)).toEqual(['All settings', 'GOODS'])
    expect(await where(240 + 30)).toEqual(['All settings', 'SAMPLE', 'Inner'])
    // The nearest ones when there are more.
    expect(await where(320)).toEqual(['One', 'Two', 'Three', 'Four'])
    // The page behind a dialog says nothing of it.
    expect(await where(340)).toEqual(['REALLY?'])
    // An area: what holds for everything in it, or for the empty spot.
    expect(await where(80, { width: 220, height: 42 })).toEqual(['All settings', 'DICTATION', 'Live: words at once'])
    expect(await where(40, { width: 220, height: 62 })).toEqual(['All settings'])
    expect(await where(180, { width: 100, height: 20 })).toEqual(['All settings', 'GOODS', 'Blue lamp'])
  })

  it('says nothing of where on a page without headings', async () => {
    expect((await pick(100, 35)).where).toEqual([])
    expect((await pick(500, 100, { width: 80, height: 60 })).where).toEqual([])
  })

  it('takes a panel by the words of its tab once, and nothing for the field of a search', async () => {
    await browsers.open(ONE, 'main', `${local.origin}/tabs`)
    expect((await pick(30, 10)).where).toEqual(['Shop', 'Goods'])
    expect((await pick(30, 30)).where).toEqual(['Shop', 'People Who buys'])
  })

  it("tells a place in a form whose field took the name of the form's own property", async () => {
    await browsers.open(ONE, 'main', `${local.origin}/issue`)
    expect(await pick(30, 30)).toMatchObject({ text: 'Send', where: ['New'] })
  })

  it('has no picture of a page that shows a kept secret', async () => {
    await browsers.close()
    const kept = new Browsers({ ...ALL_FREE, secret: async () => ({ kind: 'value', value: 'top-word' }) as never, dir, env: () => process.env, live: () => new Set(['ABC-1']), log: () => {}, onChange: () => {}, engine: { ready: async () => engine!, want: () => {}, problem: () => undefined, installed: () => engine, close: async () => {} } })
    browsers = kept
    await kept.open(ONE, 'main', `${local.origin}/`)
    channel = await kept.watch(ONE, 'main', { frame: async () => {}, files: () => {}, page: (state) => void states.push(state), place: (each, jpeg) => void picked.push({ ...each, bytes: jpeg.length }), ended: () => {} })
    expect(await act({ do: 'type', on: '#pw', secret: 'word' })).toContain('typed the secret')
    expect((await pick(100, 35)).noShot).toBeNull()
    await act({ do: 'type', on: '#name', text: 'top-word' })
    expect(await pick(120, 70)).toMatchObject({ noShot: 'secret', bytes: 0, text: 'Name: •••' })
  })

  it('has a ceiling for the list of an area, and says how much was left out', async () => {
    const long = await pick(0, 400, { width: 600, height: 380 })
    expect(long.items.length).toBeLessThanOrEqual(ITEMS)
    expect(long.items.join('').length).toBeLessThanOrEqual(ITEMS_CHARS)
    expect(long.items.length + long.more).toBeGreaterThan(38)
    expect(long.on).toBeNull()
  })

  it('takes an area with nothing in it, and keeps its place', async () => {
    const bare = await pick(500, 100, { width: 80, height: 60 })
    expect(bare).toMatchObject({ of: 'area', items: [], more: 0, box: { x: 500, y: 100, width: 80, height: 60 } })
    mark(bare)
    await lies(bare.id, { x: 500, y: 100, width: 80, height: 60 })
    channel.input([{ kind: 'wheel', x: 600, y: 300, dx: 0, dy: 50 }])
    await lies(bare.id, { x: 500, y: 50, width: 80, height: 60 })
  })

  // The picture of a scrolled page comes before the page itself knows that it has scrolled.
  it('is never left a step behind the page', async () => {
    const bare = await pick(500, 100, { width: 80, height: 60 })
    mark(bare)
    await lies(bare.id, { y: 100 })
    for (let turn = 1; turn <= 20; turn++) {
      channel.input([{ kind: 'wheel', x: 600, y: 300, dx: 0, dy: 4 }])
      await vi.waitFor(() => expect(spot(bare.id)).toMatchObject({ box: { y: 100 - 4 * turn } }), 1_000)
    }
  })

  it('keeps the marks at their places while the page scrolls and changes its size', async () => {
    channel.input([{ kind: 'size', width: 900, height: 1_100 }])
    await vi.waitFor(async () => expect((await pick(850, 1_010)).text).toBe('Right'), 5_000)
    const right = await pick(850, 1_010)
    const add = await pick(100, 35)
    const area = await pick(10, 10, { width: 220, height: 50 })
    mark(right, add, area)
    await lies(right.id, { x: 810, y: 1_000 })
    await lies(area.id, { x: 10, y: 10, width: 220, height: 50 })
    channel.input([{ kind: 'size', width: 700, height: 1_100 }])
    await lies(right.id, { x: 610, y: 1_000 })
    channel.input([{ kind: 'wheel', x: 600, y: 300, dx: 0, dy: 100 }])
    await lies(right.id, { x: 610, y: 900 })
    await vi.waitFor(() => expect(spot(add.id)).toMatchObject({ seen: false, box: { y: -80 } }))
    channel.input([{ kind: 'show', id: add.id }])
    await lies(add.id, { x: 20, y: 20 })
  })

  it('leaves the person the whole page in view after the pictures of its places, a new size too', async () => {
    for (let turn = 0; turn < 3; turn++) await pick(100, 35)
    await vi.waitFor(() => expect(frames.at(-1)).toBe('1280x800'), 4_000)
    channel.input([{ kind: 'size', width: 700, height: 600 }])
    await vi.waitFor(() => expect(frames.at(-1)).toBe('700x600'), 4_000)
    expect(new Set(frames)).toEqual(new Set(['1280x800', '700x600']))
  })

  it('loses a mark on another page and finds it again on its own', async () => {
    const add = await pick(100, 35)
    mark(add)
    await lies(add.id, { y: 20 })
    channel.input([{ kind: 'url', url: `${local.origin}/next` }])
    await lies(add.id, null)
    channel.input([{ kind: 'go', to: 'back' }])
    await lies(add.id, { y: 20 })
    await act({ do: 'click', on: '#add' })
    await browsers.act(ONE, 'main', stepsOf([{ do: 'reload' }]))
    await lies(add.id, { y: 20 })
  })

  it('lights up what is under the pointer, and nothing after', async () => {
    const lit = (box: object | null) => vi.waitFor(() => (box === null ? expect(states.at(-1)!.under).toBeNull() : expect(states.at(-1)!.under).toMatchObject(box)), 5_000)
    const look = (at: { x: number; y: number } | null): TabInput => ({ kind: 'look', at })
    channel.input([look({ x: 100, y: 35 })])
    await lit({ x: 20, y: 20, width: 200, height: 30 })
    channel.input([look(null)])
    await lit(null)
  })

  it('keeps the marks and the point of each who watches, and lets go of those of the one who left', async () => {
    const [add, word] = [await pick(100, 35), await pick(60, 190)]
    const seen: PageState[] = []
    const other = await browsers.watch(ONE, 'main', { frame: async () => {}, files: () => {}, page: (state) => void seen.push(state), place: () => {}, ended: () => {} })
    mark(add)
    other.input([{ kind: 'marks', marks: [{ id: word.id, anchor: word.anchor }] }, { kind: 'look', at: { x: 100, y: 35 } }])
    await lies(add.id, { y: 20 })
    await lies(word.id, { y: 180 })
    await vi.waitFor(() => expect(states.at(-1)!.under).toMatchObject({ y: 20 }), 5_000)
    other.close()
    await vi.waitFor(() => expect(spot(word.id)).toBeUndefined(), 5_000)
    expect(spot(add.id)).toBeDefined()
    expect(states.at(-1)!.under).toBeNull()
  })

  it('answers with no place when there is nothing', async () => {
    channel.input([{ kind: 'point', id: 'far', x: 5_000, y: 5_000 }])
    await vi.waitFor(() => expect(picked).toEqual([{ id: 'far', place: null, bytes: 0 }]), 5_000)
  })

  it("picks on a page that names globals of its own as the browser's", async () => {
    channel.input([{ kind: 'url', url: `${local.origin}/own-globals` }])
    await vi.waitFor(() => expect(states.at(-1)).toMatchObject({ url: `${local.origin}/own-globals`, loading: false }), 5_000)
    const button = await pick(40, 30)
    expect(button).toMatchObject({ on: '#add', text: 'Add' })
    const area = await pick(0, 0, { width: 400, height: 100 })
    expect(area.items).toEqual(['button "Add" #add'])
    mark(button)
    await lies(button.id, { x: 20, y: 20, width: 200, height: 20 })
  })

  it('has its picture from whoever shows the tab to a person, with the passwords as dots in every frame (BTN-2643)', async () => {
    const field = '<input data-even-keel-password value="shown">'
    await opened.page.setContent(`${field}<iframe srcdoc='${field}'></iframe>`)
    const frame = () => opened.page.frames()[1]!
    await vi.waitFor(() => frame().locator('input').waitFor({ timeout: 1_000 }))
    const drawn = () => Promise.all([opened.page.mainFrame(), frame()].map((each) => each.locator('input').evaluate((input) => getComputedStyle(input).getPropertyValue('-webkit-text-security'))))
    const seen: unknown[] = []
    opened.grabs = () => async (clip) => {
      seen.push(clip.width > 0, await drawn())
      return Buffer.from('grabbed')
    }
    expect((await pick(5, 5)).bytes).toBe('grabbed'.length)
    expect(seen).toEqual([true, ['disc', 'disc']])
    await vi.waitFor(async () => expect(await drawn()).toEqual(['none', 'none']))
  })
})

describe('a pick that fails', () => {
  it.each([
    ['breaks', () => Promise.reject(new Error('CSS.escape is not a function\n  at pick')), 'CSS.escape is not a function'],
    ['is not answered', () => new Promise(() => {}), 'no answer in 3 s'],
  ])('is told when the page %s, with the reason', async (_, evaluate, reason) => {
    vi.useFakeTimers()
    try {
      const places = new Places({ page: { isClosed: () => false, evaluate, reaches: async () => false }, hidden: new Hidden(), collect: async () => {}, shot: async () => 'failed' })
      const said: unknown[] = []
      places.onPicked((picked, _jpeg, why) => said.push([picked, why]))
      places.take({ kind: 'point', id: 'one', x: 1, y: 1 })
      await vi.advanceTimersByTimeAsync(3_000)
      expect(said).toEqual([[{ id: 'one', place: null, failed: true }, reason]])
    } finally {
      vi.useRealTimers()
    }
  })
})
