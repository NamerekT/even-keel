import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ALL_FREE, site, testEngine, type Site } from './engine.fixture.js'
import { Browsers, TABS_EACH, type Caller } from './host.js'
import type { PageState, TabChannel, TabInput } from './live.js'
import { stepsOf } from './steps.js'

const engine = testEngine()
const ONE: Caller = { project: 'p1', task: 'ABC-1' }
const TWO: Caller = { project: 'p1', task: 'ABC-2' }

const PAGE = `<title>Shop</title><style>body{margin:0}body>*{margin:0;position:absolute;left:20px;width:200px;height:30px}</style>
<a style="top:20px" href="/next" target="_blank">Blank</a>
<button style="top:60px" onclick="window.open('/next')">Window</button>
<button style="top:100px" onclick="const w = window.open('about:blank'); setTimeout(() => (w.location = '/next'), 200)">Late</button>`

const press = (x: number, y: number): TabInput[] => [{ kind: 'mouse', type: 'move', x, y }, { kind: 'mouse', type: 'down', x, y, clicks: 1 }, { kind: 'mouse', type: 'up', x, y, clicks: 1 }]
const [BLANK, WINDOW, LATE] = [press(40, 35), press(60, 75), press(60, 115)]
const ENTER = (['down', 'up'] as const).map((type): TabInput => ({ kind: 'key', type, key: 'Enter', code: 'Enter', keyCode: 13, ...(type === 'down' && { text: '\r' }) }))

describe.skipIf(engine === undefined)("the session's open tabs, told to the person (BTN-2390)", { timeout: 30_000 }, () => {
  let local: Site
  let dir: string
  let browsers: Browsers
  let states: PageState[]
  let channel: TabChannel
  const last = () => states.at(-1)!
  const saw = (state: object) => vi.waitFor(() => expect(last()).toMatchObject(state), 5_000)
  const opened = () => last().tabs.filter(({ opener }) => opener !== null).map(({ name, opener, url }) => ({ name, opener, url }))
  const sawOpened = (...tabs: object[]) => vi.waitFor(() => expect(opened()).toEqual(tabs), 5_000)

  beforeAll(async () => {
    local = await site({ '/': PAGE, '/next': '<title>Next</title><h1>Next</h1>' })
  })
  afterAll(() => local.close())
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'even-keel-tabs-'))
    states = []
    browsers = new Browsers({
      ...ALL_FREE,
      dir,
      env: () => process.env,
      live: () => new Set(['ABC-1', 'ABC-2']),
      log: () => {},
      onChange: () => {},
      engine: { ready: async () => engine!, want: () => {}, problem: () => undefined, installed: () => engine, close: async () => {} },
    })
    await browsers.open(ONE, 'main', `${local.origin}/`)
    channel = await browsers.watch(ONE, 'main', { frame: async () => {}, files: () => {}, place: () => {}, page: (state) => void states.push(state), ended: () => {} })
  })
  afterEach(async () => {
    await browsers.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })

  it.each([
    ['a link to a new tab', () => BLANK],
    ['a script', () => WINDOW],
    ['a script that gives the address later', () => LATE],
  ])("tells of a tab the person's press opened by %s", async (_, input) => {
    channel.input(input())
    await sawOpened({ name: 'popup-1', opener: 'person', url: `${local.origin}/next` })
  })

  it("tells of a tab the agent's step opened as the agent's", async () => {
    await browsers.act(ONE, 'main', stepsOf([{ do: 'click', on: 'text=Blank' }]))
    await sawOpened({ name: 'popup-1', opener: 'agent', url: `${local.origin}/next` })
  })

  it("tells of the tabs nobody's page opened too, and never of another session's", async () => {
    await browsers.open(TWO, 'theirs', `${local.origin}/next`)
    await browsers.open(ONE, 'more', `${local.origin}/next`)
    await vi.waitFor(() => expect(last().tabs.map(({ name, opener }) => [name, opener])).toEqual([['main', null], ['more', null]]), 5_000)
  })

  it('gives a tab that comes under the name of a closed one an id of its own', async () => {
    channel.input(BLANK)
    await vi.waitFor(() => expect(opened()).toHaveLength(1), 5_000)
    const first = last().tabs.at(-1)!.id
    await browsers.closeFor({ ...ONE, name: 'popup-1' })
    await sawOpened()
    channel.input(BLANK)
    await vi.waitFor(() => expect(opened()).toHaveLength(1), 5_000)
    expect(last().tabs.at(-1)).toMatchObject({ name: 'popup-1' })
    expect(last().tabs.at(-1)!.id).not.toBe(first)
  })

  it('says that one more tab was closed for the limit, until a tab is closed', async () => {
    for (let index = 1; index < TABS_EACH; index++) await browsers.open(ONE, `t${index}`, 'about:blank')
    const full = { failed: { code: 'browser.popupFull', params: { limit: TABS_EACH } } }
    channel.input(BLANK)
    await saw(full)
    expect(last().tabs).toHaveLength(TABS_EACH)
    await browsers.closeFor({ ...ONE, name: 't1' })
    await saw({ failed: null })
    channel.input(BLANK)
    await sawOpened({ name: 'popup-1', opener: 'person', url: `${local.origin}/next` })
  })

  it('leaves the word of the limit on view as the key that opened the tab is let go', async () => {
    for (let index = 1; index < TABS_EACH; index++) await browsers.open(ONE, `t${index}`, 'about:blank')
    channel.input([{ kind: 'key', type: 'down', key: 'Tab', code: 'Tab', keyCode: 9 }, { kind: 'key', type: 'up', key: 'Tab', code: 'Tab', keyCode: 9 }])
    channel.input([ENTER[0]!])
    await saw({ failed: { code: 'browser.popupFull' } })
    channel.input([ENTER[1]!])
    channel.input([{ kind: 'name', name: 'Stand' }])
    await saw({ label: 'Stand', failed: { code: 'browser.popupFull' } })
  })

  it("closes a tab for the person and tells the agent so; one that is gone already is no failure", async () => {
    await browsers.open(ONE, 'more', `${local.origin}/next`)
    await browsers.closeFor({ ...ONE, name: 'more' })
    await browsers.closeFor({ ...ONE, name: 'more' })
    await browsers.closeFor({ project: 'p2', task: 'ABC-1', name: 'main' })
    expect(await browsers.list(ONE)).toHaveLength(1)
    await expect(browsers.look(ONE, 'more', {})).rejects.toThrow('the person closed tab more')
    await browsers.open(ONE, 'more', `${local.origin}/next`)
    await browsers.closeTab(ONE, 'more')
    await expect(browsers.look(ONE, 'more', {})).rejects.toThrow('there is no tab more')
  })
})
