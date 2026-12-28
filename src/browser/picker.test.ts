import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser, Page } from 'playwright-core'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { QUIET_MS } from './drive.js'
import { ALL_FREE, launchEngine, site, testEngine, type Site } from './engine.fixture.js'
import { Browsers, type Caller } from './host.js'
import type { PagePicker, PageState, TabChannel, TabInput } from './live.js'
import { NO_MENUS, Picker } from './picker.js'
import { stepsOf } from './steps.js'
import { pause } from './wait.js'

const engine = testEngine()
const ONE: Caller = { project: 'p1', task: 'ABC-1' }

const FIELDS = `<style>body{margin:0;height:3000px}body>*{margin:0;position:absolute;left:20px;width:200px;height:30px;box-sizing:border-box}</style>
<select id="colour" aria-label="Colour" style="top:20px"><option>White<optgroup label="Dark"><option>Black<option hidden>Grey<option disabled>Brown</optgroup></select>
<input id="day" aria-label="Day" type="date" min="2026-01-01" value="2026-12-01" style="top:60px">
<input id="tint" aria-label="Tint" type="color" value="#102030" style="top:100px">
<p id="n" style="top:300px;width:900px"></p>
<script>const said=[];for(const type of ['touchstart','touchend','touchcancel','pointercancel','contextmenu','focusin','click'])addEventListener(type,()=>{said.push(type+' '+Date.now()%100000);n.textContent=said.join(', ')},true);for(const type of ['input','change','keydown'])addEventListener(type,(e)=>{said.push(type+' '+e.target.id+' '+(e.key||e.target.value));n.textContent=said.join(', ')})</script>`

const press = (x: number, y: number): TabInput[] => [{ kind: 'mouse', type: 'move', x, y }, { kind: 'mouse', type: 'down', x, y, clicks: 1 }, { kind: 'mouse', type: 'up', x, y, clicks: 1 }]
const key = (name: string, code: string, keyCode: number, text?: string): TabInput[] => [
  { kind: 'key', type: 'down', key: name, code, keyCode, ...(text !== undefined && { text }) },
  { kind: 'key', type: 'up', key: name, code, keyCode },
]
const [COLOUR, DAY, TINT, ASIDE] = [press(100, 35), press(208, 75), press(100, 115), press(600, 500)]

describe.skipIf(engine === undefined)('a list the browser opens outside the picture (BTN-2316)', { timeout: 30_000 }, () => {
  let local: Site
  let other: Site
  let dir: string
  let browsers: Browsers
  let states: PageState[]
  let channel: TabChannel
  const last = () => states.at(-1)!
  const act = (...steps: unknown[]) => browsers.act(ONE, 'main', stepsOf(steps))
  const sees = (text: string) => vi.waitFor(async () => expect(await browsers.look(ONE, 'main', {})).toContain(text), 4_000)
  const shut = () => vi.waitFor(() => expect(last().picker).toBeNull(), 5_000)
  const opened = async (batch: TabInput[]): Promise<PagePicker> => {
    channel.input(batch)
    await vi.waitFor(() => expect(last().picker).not.toBeNull(), 5_000)
    return last().picker!
  }
  const watch = () => browsers.watch(ONE, 'main', { frame: async () => {}, files: () => {}, page: (state) => void states.push(state), ended: () => {} })

  beforeAll(async () => {
    other = await site({ '/': FIELDS })
    local = await site({ '/': FIELDS, '/around': `<style>body{margin:0}</style><iframe src="${other.origin.replace('127.0.0.1', 'localhost')}/" style="position:absolute;left:50px;top:40px;width:500px;height:400px;border:0"></iframe>` })
  })
  afterAll(() => Promise.all([local.close(), other.close()]))
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'even-keel-picker-'))
    states = []
    browsers = new Browsers({
      ...ALL_FREE,
      dir,
      env: () => process.env,
      live: () => new Set(['ABC-1']),
      log: () => {},
      onChange: () => {},
      engine: { ready: async () => engine!, want: () => {}, problem: () => undefined, installed: () => engine, close: async () => {} },
    })
    await browsers.open(ONE, 'main', `${local.origin}/`)
    channel = await watch()
  })
  afterEach(async () => {
    await browsers.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })

  it('tells the options of a pressed list and where it stands, and gives the page the one picked', async () => {
    const picker = await opened(COLOUR)
    expect(picker).toMatchObject({ type: 'select', name: 'Colour', value: '0', box: { x: 20, y: 20, width: 200, height: 30 } })
    expect(picker.options).toEqual([
      { value: '0', label: 'White', group: null, off: false },
      { value: '1', label: 'Black', group: 'Dark', off: false },
      { value: '3', label: 'Brown', group: 'Dark', off: true },
    ])
    channel.input([{ kind: 'pick', id: picker.id, value: '1' }])
    await shut()
    const { text } = await act({ do: 'scroll', text: 'top' })
    await sees('input colour Black, change colour Black')
    expect(text).toContain('pressed "Colour"; chose in "Colour"')
    expect(await browsers.look(ONE, 'main', {})).not.toContain('keydown')
  })

  it('tells of a list opened by a key', async () => {
    channel.input([...COLOUR, ...key('Escape', 'Escape', 27)])
    await shut()
    expect(await opened(key(' ', 'Space', 32, ' '))).toMatchObject({ type: 'select', name: 'Colour' })
  })

  it.each(Array.from({ length: 6 }, (_, index) => index))('tells of a list opened by a finger %i', async () => {
    const lines: string[] = ((globalThis as { probe?: string[] }).probe = [])
    lines.push(`${Date.now() % 100_000} input`)
    const picker = await opened([{ kind: 'touch', type: 'start', points: [{ id: 1, x: 100, y: 35 }] }, { kind: 'touch', type: 'end', points: [] }]).catch(async (error: unknown) => {
      process.stderr.write(`FINGER ${lines.join(' | ')} PAGE ${(await browsers.look(ONE, 'main', {})).replaceAll('\n', ' ')}\n`)
      throw error
    })
    expect(picker).toMatchObject({ type: 'select' })
  })

  it('closes with nothing picked, and with a press beside it', async () => {
    const picker = await opened(COLOUR)
    channel.input([{ kind: 'pick', id: picker.id, value: null }])
    await shut()
    const again = await opened(COLOUR)
    expect(again.id).not.toBe(picker.id)
    channel.input(ASIDE)
    await shut()
    expect(await browsers.look(ONE, 'main', {})).not.toContain('change colour')
  })

  it('takes no option that is off, and nothing for a list closed before', async () => {
    const picker = await opened(COLOUR)
    channel.input([{ kind: 'pick', id: 'another', value: '1' }, { kind: 'pick', id: picker.id, value: '3' }])
    await shut()
    channel.input([{ kind: 'pick', id: picker.id, value: '1' }])
    expect((await act({ do: 'scroll', text: 'top' })).text).not.toContain('chose')
    expect(await browsers.look(ONE, 'main', {})).not.toContain('change colour')
  })

  it.each([
    ['a date', DAY, { type: 'date', name: 'Day', value: '2026-12-01', min: '2026-01-01', max: '' }, '2026-12-24', 'change day 2026-12-24'],
    ['a colour', TINT, { type: 'color', name: 'Tint', value: '#102030' }, '#aabbcc', 'change tint #aabbcc'],
  ])('tells of the window of %s, and gives the page the value', async (_, batch, about, value, said) => {
    const picker = await opened(batch)
    expect(picker).toMatchObject({ ...about, options: [] })
    channel.input([{ kind: 'pick', id: picker.id, value }])
    await shut()
    await sees(said)
  })

  it("finds a list in another site's frame, by its place in the whole page", async () => {
    await browsers.open(ONE, 'main', `${local.origin}/around`)
    const picker = await opened(press(150, 75))
    expect(picker).toMatchObject({ name: 'Colour', box: { x: 70, y: 60 } })
    channel.input([{ kind: 'pick', id: picker.id, value: '1' }])
    await shut()
    await sees('change colour Black')
  })

  it('keeps the tab with the person while the list is open', { timeout: 15_000 }, async () => {
    const picker = await opened(COLOUR)
    let done = false
    const step = act({ do: 'scroll', text: 'top' }).then(() => (done = true))
    await new Promise((resolve) => setTimeout(resolve, QUIET_MS + 500))
    expect(done).toBe(false)
    channel.input([{ kind: 'pick', id: picker.id, value: '1' }])
    await step
  })
})

/** On macOS the list is a menu of the system: a key sent to the tab goes to the page, and the list stays open. */
describe.skipIf(engine === undefined)('a list no key reaches (BTN-2321)', { timeout: 30_000 }, () => {
  // A page that forbids inline styles takes no style attribute back as text.
  const PAGE = `<meta http-equiv="Content-Security-Policy" content="style-src 'none'"><select id="colour" aria-label="Colour"><option>White<option>Black</select>
<script>colour.style.margin='20px';window.said=[];for(const type of ['keydown','blur','focus','input','change'])colour.addEventListener(type,()=>said.push(type))</script>`
  let browser: Browser
  let page: Page
  let picker: Picker
  let pressed: string[]
  const list = () => page.evaluate(`({ open: colour.matches(':open'), focused: document.activeElement === colour, style: colour.getAttribute('style'), value: colour.value, said })`)

  beforeAll(async () => {
    browser = await launchEngine(engine!)
  })
  afterAll(() => browser?.close())
  beforeEach(async () => {
    page = await browser.newPage()
    await page.setContent(PAGE)
    pressed = []
    page.keyboard.press = async (name) => void pressed.push(name)
    picker = new Picker(page, () => true, () => {})
    await pressField()
    await vi.waitFor(() => expect(picker.now).not.toBeNull(), 5_000)
  })
  afterEach(() => page.close())
  /** As a person's press: the picker hears it, then the page gets it. */
  const pressField = async () => {
    picker.heard(press(40, 30)[1]!)
    await page.mouse.click(40, 30)
    picker.look()
  }

  it.each([
    ['with the option picked', '1', { value: 'Black', said: ['focus', 'input', 'change'] }],
    ['with nothing picked', null, { value: 'White', said: ['focus'] }],
  ])('closes it %s, and the page sees no more than that', async (_, value, left) => {
    expect(await picker.pick(picker.now!.id, value)).toBe(value !== null)
    // Longer than the next read of an open list, which would bring it back.
    await pause(600)
    expect(picker.now).toBeNull()
    expect(await list()).toEqual({ open: false, focused: true, style: 'margin: 20px;', ...left })
    expect(pressed).toEqual([])
  })

  it('opens again after that', async () => {
    await picker.pick(picker.now!.id, null)
    await pressField()
    await vi.waitFor(() => expect(picker.now).not.toBeNull(), 5_000)
    expect(await list()).toMatchObject({ open: !NO_MENUS })
  })
})

/** On headless macOS Chromium cancels a list at once: the menu is the system's, and such a window shows none (BTN-2690). */
describe.skipIf(engine === undefined)('a list the browser shows no menu of (BTN-2690)', { timeout: 30_000 }, () => {
  const PAGE = `<style>body{margin:0}select{position:absolute;left:20px;top:20px;width:200px;height:30px}#rows{top:60px;height:60px}</style>
<select id="colour" aria-label="Colour"><option>White<option>Black</select><select id="rows" aria-label="Rows" size="3"><option>One<option>Two</select>`
  let browser: Browser
  let page: Page
  let picker: Picker
  const [down, escape] = [(x: number, y: number) => press(x, y)[1]!, key('Escape', 'Escape', 27)[0]!]
  const inputs = (input: TabInput) => {
    picker.heard(input)
    picker.look()
  }
  const told = (value: object | null) => vi.waitFor(() => (value === null ? expect(picker.now).toBeNull() : expect(picker.now).toMatchObject(value)), 5_000)
  const COLOUR_LIST = { type: 'select', name: 'Colour', value: '0', box: { x: 20, y: 20, width: 200, height: 30 } }

  beforeAll(async () => {
    browser = await launchEngine(engine!)
  })
  afterAll(() => browser?.close())
  beforeEach(async () => {
    page = await browser.newPage()
    await page.setContent(PAGE)
    picker = new Picker(page, () => true, () => {}, true)
    // Focused and not open, as the field stands there once the browser has cancelled its list.
    await page.focus('#colour')
  })
  afterEach(() => page.close())

  it('tells the list of a field the person pressed', async () => {
    inputs(down(100, 35))
    await told(COLOUR_LIST)
    expect(await page.evaluate(`colour.matches(':open')`)).toBe(false)
  })

  it('tells none until the person asks, and sends it away by a press elsewhere and by Escape', async () => {
    picker.look()
    await pause(600)
    expect(picker.now).toBeNull()
    inputs(down(100, 35))
    await told(COLOUR_LIST)
    inputs(down(600, 500))
    await told(null)
    inputs(key(' ', 'Space', 32, ' ')[0]!)
    await told(COLOUR_LIST)
    inputs(escape)
    await told(null)
  })

  it('tells none for a list that stands in the page', async () => {
    await page.focus('#rows')
    inputs(down(100, 70))
    await pause(600)
    expect(picker.now).toBeNull()
  })

  it('gives the page the option picked, and keeps the list closed after that', async () => {
    inputs(down(100, 35))
    await told(COLOUR_LIST)
    expect(await picker.pick(picker.now!.id, '1')).toBe(true)
    await pause(600)
    expect(picker.now).toBeNull()
    expect(await page.evaluate('colour.value')).toBe('Black')
  })
})

/** The browser neither draws such a list in a headless page nor calls its field `:open`. */
describe.skipIf(engine === undefined)('the suggestions of a field (BTN-2317)', { timeout: 30_000 }, () => {
  const CITIES = `<style>body{margin:0;height:3000px}body>*{margin:0;position:absolute;left:20px;width:200px;height:30px;box-sizing:border-box}</style>
<input id="city" aria-label="City" list="cities" style="top:20px"><datalist id="cities"><option value="Berlin" label="Germany"><option value="Bern">Switzerland</option><option>Paris<option value="Bern"><option value=""><option value="Oslo" disabled></datalist>
<input id="plain" aria-label="Plain" style="top:60px"><input id="late" aria-label="Late" list="found" style="top:100px"><datalist id="found"></datalist>
<input id="fixed" aria-label="Fixed" list="cities" readonly style="top:140px"><input id="secret" type="password" list="cities" style="top:180px">
<script>window.said=[];for(const type of ['input','change','keydown'])addEventListener(type,(e)=>said.push(type+' '+e.target.id+' '+(e.key||e.target.value)))
late.addEventListener('input',()=>setTimeout(()=>{found.innerHTML='<option value="'+late.value+'-1"><option value="'+late.value+'-2">'},700))</script>`
  const [CITY, PLAIN, LATE, FIXED, SECRET] = [press(100, 35), press(100, 75), press(100, 115), press(100, 155), press(100, 195)]
  const letter = (char: string) => key(char, `Key${char.toUpperCase()}`, char.toUpperCase().charCodeAt(0), char)
  let local: Site
  let browser: Browser
  let page: Page
  let picker: Picker
  const does = async (...batch: TabInput[]) => {
    for (const input of batch) {
      picker.heard(input)
      if (input.kind === 'mouse' && input.type === 'move') await page.mouse.move(input.x, input.y)
      else if (input.kind === 'mouse') await page.mouse[input.type === 'down' ? 'down' : 'up']()
      else if (input.kind === 'key') await page.keyboard[input.type](input.key)
      else if (input.kind === 'text') await page.keyboard.insertText(input.text)
    }
    picker.look()
  }
  const values = () => picker.now?.options.map((option) => option.value) ?? null
  // Longer than every look the picker takes while a busy page does not answer.
  const offers = (...wanted: string[]) => vi.waitFor(() => expect(values()).toEqual(wanted), 5_000)
  const shut = () => vi.waitFor(() => expect(picker.now).toBeNull(), 5_000)
  /** Longer than every look after an input. */
  const never = async () => {
    await pause(600)
    expect(picker.now).toBeNull()
  }

  beforeAll(async () => {
    const other = await site({ '/': CITIES })
    local = await site({ '/': CITIES, '/around': `<style>body{margin:0}</style><input id="mine" list="own" style="position:absolute;top:500px;left:20px"><datalist id="own"><option>Mine</datalist><iframe src="${other.origin.replace('127.0.0.1', 'localhost')}/" style="position:absolute;left:50px;top:40px;width:500px;height:400px;border:0"></iframe>` })
    const close = local.close
    local.close = async () => void (await Promise.all([close(), other.close()]))
    browser = await launchEngine(engine!)
  })
  afterAll(async () => {
    await browser?.close()
    await local.close()
  })
  beforeEach(async () => {
    page = await browser.newPage()
    await page.goto(`${local.origin}/`)
    picker = new Picker(page, () => true, () => {})
  })
  afterEach(() => page.close())

  it('tells them on a press on the field, each once, with what stands beside the value', async () => {
    await does(...CITY)
    await offers('Berlin', 'Bern', 'Paris')
    expect(picker.now).toMatchObject({ type: 'datalist', name: 'City', value: '', box: { x: 20, y: 20, width: 200, height: 30 } })
    expect(picker.now!.options).toEqual([
      { value: 'Berlin', label: 'Berlin', note: 'Germany', group: null, off: false },
      { value: 'Bern', label: 'Bern', note: 'Switzerland', group: null, off: false },
      { value: 'Paris', label: 'Paris', group: null, off: false },
    ])
  })

  it('keeps those the typed text is found in, and none once it is a suggestion whole', async () => {
    await does(...CITY, { kind: 'text', text: 'B' })
    await offers('Berlin', 'Bern')
    const { id } = picker.now!
    await does({ kind: 'text', text: 'ern' })
    await shut()
    await does(...key('Backspace', 'Backspace', 8))
    await offers('Berlin', 'Bern')
    expect(picker.now!.id).not.toBe(id)
    await does({ kind: 'text', text: ' ger' })
    await offers('Berlin')
  })

  it('gives the page the one picked as typed by hand, and does not open again', async () => {
    await does(...CITY, ...letter('b'))
    await offers('Berlin', 'Bern')
    expect(await picker.pick(picker.now!.id, 'Berlin')).toBe(true)
    await never()
    expect(await page.evaluate('({ value: city.value, focused: document.activeElement === city, said })')).toEqual({ value: 'Berlin', focused: true, said: ['keydown city b', 'input city b', 'input city Berlin', 'change city Berlin'] })
  })

  it('closes with nothing picked, the page gets no key of it, and an arrow opens it again', async () => {
    await does(...CITY)
    await offers('Berlin', 'Bern', 'Paris')
    expect(await picker.pick(picker.now!.id, null)).toBe(false)
    await never()
    expect(await page.evaluate('said')).toEqual([])
    await does(...key('ArrowDown', 'ArrowDown', 40))
    await offers('Berlin', 'Bern', 'Paris')
  })

  it.each([
    ['a press beside the field', PLAIN],
    ['Enter', key('Enter', 'Enter', 13, '\r')],
    ['Tab', key('Tab', 'Tab', 9)],
  ])('closes by %s', async (_, batch) => {
    await does(...CITY)
    await offers('Berlin', 'Bern', 'Paris')
    await does(...batch)
    await shut()
    await never()
  })

  it('stays closed on a press elsewhere that leaves the focus in the field', async () => {
    await page.evaluate("addEventListener('mousedown', (event) => event.target === document.documentElement || event.target === document.body ? event.preventDefault() : undefined)")
    await does(...CITY)
    await offers('Berlin', 'Bern', 'Paris')
    await does(...press(600, 500))
    await shut()
    expect(await page.evaluate('document.activeElement.id')).toBe('city')
    await never()
  })

  it('waits for the ones the page finds after the typing', async () => {
    await does(...LATE, ...letter('x'))
    await offers('x-1', 'x-2')
  })

  it.each([
    ['a field that cannot be changed', FIXED],
    ['a password', SECRET],
    ['a field without them', PLAIN],
  ])('tells none for %s', async (_, batch) => {
    await does(...batch)
    await never()
  })

  it("finds them in another site's frame, and leaves them with the focus", async () => {
    await page.goto(`${local.origin}/around`)
    // A press on such a frame goes nowhere until it is drawn; a person presses on a picture of it.
    await page.screenshot()
    await does(...press(150, 75))
    await offers('Berlin', 'Bern', 'Paris')
    expect(picker.now!.box).toMatchObject({ x: 70, y: 60 })
    await does(...press(100, 510), ...letter('m'))
    await offers('Mine')
  })
})
