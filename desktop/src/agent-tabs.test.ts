import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDown, AppUp, CallFile } from '../../src/browser/app-call.js'
import { bridgedBrowser, type BridgedBrowser } from '../../src/browser/bridge.fixture.js'
import { site, testEngine, type Site } from '../../src/browser/engine.fixture.js'
import type { PageState, TabChannel } from '../../src/browser/live.js'
import type { CarryTab } from '../../src/link/tab-line.js'
import { AgentTabs, appAddresses, type AgentPlace, type AgentTab } from './agent-tabs.js'

const engine = testEngine()
const SCOPE = { project: 'p', task: 'ABC-1' }
type Answer = Extract<AppUp, { kind: 'answer' }>

describe('appAddresses', () => {
  const place = (url: string) => appAddresses(() => ['https://keel.example.com']).placeOf(url, { own: [], allowed: [] })

  it('opens the localhost of the machine, and never a way to the person\'s own computer', async () => {
    for (const url of ['http://localhost:3000/', 'http://127.0.0.1:3000/', 'http://[::1]:3000/', 'http://abc.localhost:3000/']) expect(await place(url), url).toBe('free')
    for (const url of ['http://0.0.0.0:3000/', 'http://[::]:3000/', 'http://[::ffff:127.0.0.1]:3000/']) expect(await place(url), url).toBe('closed')
  })

  describe('the addresses of the machine', () => {
    const here = { hosts: ['bench', '192.0.2.20', '172.17.0.1'], ports: [4747] }
    const from = (mine: string[]) => {
      const { placeOf } = appAddresses(() => [], () => here, () => mine)
      return (url: string) => placeOf(url, { own: [], allowed: [] })
    }

    it('are free from another computer, but not one both have, nor Even Keel there', async () => {
      const place = from(['desk', '192.0.2.30', '172.17.0.1'])
      expect(await place('http://192.0.2.20:3000/')).toBe('free')
      expect(await place('http://172.17.0.1:3000/')).toBe('foreign')
      expect(await place('http://192.0.2.30:3000/')).toBe('foreign')
      for (const host of ['192.0.2.20', 'bench', 'localhost']) expect(await place(`http://${host}:4747/`), host).toBe('closed')
    })

    it('are all free when the machine is this computer', async () => {
      const place = from(['bench', '192.0.2.20', '172.17.0.1'])
      for (const url of ['http://192.0.2.20:3000/', 'http://172.17.0.1:3000/']) expect(await place(url), url).toBe('free')
    })

    it('are foreign when the machine does not say them', async () => {
      const { placeOf } = appAddresses(() => [], () => undefined, () => ['desk', '192.0.2.30'])
      for (const url of ['http://192.0.2.20:3000/', 'http://192.0.2.30:3000/']) expect(await placeOf(url, { own: [], allowed: [] }), url).toBe('foreign')
    })
  })

  it('never opens Even Keel itself', async () => {
    expect(await place('https://keel.example.com/api/state')).toBe('closed')
  })
})

describe.skipIf(engine === undefined)('AgentTabs', { timeout: 30_000 }, () => {
  let local: Site
  let dir: string
  let said: AppUp[]
  let came: AgentTab[]
  let places: AgentPlace[]
  let browsers: BridgedBrowser[]
  let tabs: AgentTabs
  /** How the way to the hub shows a tab; what it was given. */
  let carry: CarryTab
  /** The sizes asked for, and whether the tab takes them. */
  let sizes: string[]
  let takesSize: boolean
  let viewSize: { width: number; height: number } | undefined
  let calls = 0

  let askForeign: boolean | undefined
  const RULES = { rules: { own: [], allowed: [] }, risky: [], unattended: false, closed: [] }
  const send = (down: Omit<Extract<AppDown, { kind: 'call' }>, keyof typeof RULES | 'id' | 'kind'>): Promise<Answer> => {
    const id = `call-${++calls}`
    tabs.take({ kind: 'call', id, ...RULES, ...(askForeign !== undefined && { askForeign }), ...down })
    return answered(id)
  }
  const answered = (id: string) =>
    vi.waitFor(
      () => {
        const found = said.find((each): each is Answer => each.kind === 'answer' && each.id === id)
        expect(found, id).toBeDefined()
        return found!
      },
      { timeout: 20_000 },
    )
  const call = (name: string, args: object = {}, more: { machine?: string; task?: string; files?: CallFile[] } = {}) =>
    send({ machine: more.machine ?? 'server', scope: { ...SCOPE, task: more.task ?? SCOPE.task }, files: more.files ?? [], message: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } } })
  const textOf = ({ reply }: Answer) => (reply.result as { content: { text?: string }[] }).content.map(({ text }) => text ?? '').join('\n')

  beforeAll(async () => {
    local = await site({
      '/': '<title>Start</title><button onclick="this.textContent=\'Pressed\'">Press</button><a href="/" target="_blank">Another</a>',
      '/leads': '<title>Leads</title><a href="http://example.test/">Away</a>',
      '/files': '<input type="file" aria-label="File" onchange="this.files[0].text().then((text) => document.body.append(this.files[0].name + \': \' + text))">',
      '/signed': (req, res) => void res.writeHead(200, { 'content-type': 'text/html' }).end(`<p>cookie: ${req.headers.cookie ?? 'none'}</p><p id="kept"></p><script>kept.textContent = 'storage: ' + localStorage.getItem('user')</script>`),
      '/gives': '<a href="/report.txt">Report</a>',
      '/report.txt': (_req, res) => void res.writeHead(200, { 'content-disposition': 'attachment; filename="report.txt"' }).end('the report'),
    })
  })
  afterAll(() => local.close())
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'even-keel-agent-tabs-'))
    ;[said, came, places, browsers, sizes, takesSize] = [[], [], [], [], [], false]
    viewSize = undefined
    carry = async () => {}
    askForeign = undefined
    tabs = new AgentTabs({
      dir: join(dir, 'tabs'),
      downloadsDir: join(dir, 'downloads'),
      version: '1',
      hub: () => 'https://keel.example.com',
      context: async (place, artifactsDir) => {
        places.push(place)
        const real = await bridgedBrowser(engine!, artifactsDir)
        browsers.push(real)
        return (await chromium.connectOverCDP(real.bridge, { noDefaults: true, isLocal: true, artifactsDir })).contexts()[0]!
      },
      say: (up) => said.push(up),
      came: (tab) => came.push(tab),
      carry: (channel, watch) => carry(channel, watch),
      resize: (_tab, { width, height }) => {
        sizes.push(`${width}x${height}`)
        return takesSize
      },
      sizeOf: () => viewSize,
      paints: () => false,
      log: () => {},
    })
  })
  afterEach(async () => {
    tabs.reset()
    await Promise.all(browsers.map((each) => each.close()))
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })

  it('does a call of a session and tells which tabs it has', async () => {
    const opened = await call('tab_open', { url: `${local.origin}/` })
    expect(textOf(opened)).toContain('Start')
    expect(opened.tabs).toEqual(['main'])
    expect(came.map(({ id }) => id)).toEqual(['agent:p/ABC-1/main'])
    expect(textOf(await call('tab_act', { steps: [{ do: 'click', on: 'text=Press' }] }))).toContain('Pressed')
    expect((await call('tab_close')).tabs).toEqual([])
  })

  it('names the tab a page opens', async () => {
    await call('tab_open', { url: `${local.origin}/` })
    const { tabs: open } = await call('tab_act', { steps: [{ do: 'click', on: 'text=Another' }] })
    expect(open).toEqual(['main', 'popup-1'])
    expect(came.map(({ name }) => name)).toEqual(['main', 'popup-1'])
  })

  it('keeps the tabs of another session and of another machine apart', async () => {
    await call('tab_open', { url: `${local.origin}/` })
    expect(textOf(await call('tab_look', {}, { task: 'ABC-2' }))).toContain('there is no tab main')
    const other = await call('tab_look', {}, { machine: 'laptop' })
    expect(textOf(other)).toContain('there is no tab main')
    expect(other.tabs).toEqual([])
    await call('tab_open', { url: `${local.origin}/` }, { machine: 'laptop' })
    expect(places).toEqual([{ machine: 'server', project: 'p' }, { machine: 'laptop', project: 'p' }])
  })

  it('gives a page the files that came with the call, and none from outside its folder', async () => {
    await call('tab_open', { url: `${local.origin}/files` })
    const attach = { steps: [{ do: 'attach', on: 'input', files: ['docs/note.txt'] }, { do: 'wait', text: 'note.txt: hello' }] }
    expect(textOf(await call('tab_act', attach, { files: [{ path: 'docs/note.txt', data: Buffer.from('hello').toString('base64') }] }))).toContain('note.txt: hello')
    const { reply } = await call('tab_act', attach, { files: [{ path: '../../out.txt', data: '' }] })
    expect((reply.result as { isError?: boolean }).isError).toBe(true)
    expect(readdirSync(dir)).toEqual(['tabs'])
  })

  it('sends a file of a page back with the answer that names it', async () => {
    await call('tab_open', { url: `${local.origin}/gives` })
    const answer = await call('tab_act', { steps: [{ do: 'click', on: 'text=Report' }] })
    expect(textOf(answer)).toContain('downloaded .temp/downloads/report.txt')
    expect(answer.files).toEqual([{ path: '.temp/downloads/report.txt', data: Buffer.from('the report').toString('base64') }])
  })

  /** The list the hub was told last. */
  const listed = () => said.findLast((each): each is Extract<AppUp, { kind: 'downloads' }> => each.kind === 'downloads')?.files ?? []
  const part = async (file: string, chat = SCOPE.task) => {
    const id = `part-${++calls}`
    tabs.take({ kind: 'download', id, project: SCOPE.project, chat, file, act: 'read', offset: 4, length: 100 })
    return vi.waitFor(() => {
      const found = said.find((each): each is Extract<AppUp, { kind: 'part' }> => each.kind === 'part' && each.id === id)
      expect(found, id).toBeDefined()
      return found!
    }, 5_000)
  }

  it('keeps a file of a page for the person past its tab, and gives it in parts to its chat alone', async () => {
    await call('tab_open', { url: `${local.origin}/gives` })
    await call('tab_act', { steps: [{ do: 'click', on: 'text=Report' }] })
    await call('tab_close')
    await vi.waitFor(() => expect(listed()).toMatchObject([{ name: 'report.txt', size: 10, state: 'ready', by: 'agent', chat: SCOPE.task }]), 5_000)
    const [file] = listed()
    expect(file).not.toHaveProperty('path')
    expect(await part(file!.id)).toMatchObject({ size: 10, data: Buffer.from('report').toString('base64') })
    expect(await part(file!.id, 'ABC-2')).toMatchObject({ failed: { code: 'browser.fileGone' } })
  })

  it('opens a tab moved from the machine with its sign-in, and the next call waits for it', async () => {
    const left = { url: `${local.origin}/signed`, cookies: [{ name: 'session', value: 'abc', domain: '127.0.0.1', path: '/', expires: -1, httpOnly: true, secure: false, sameSite: 'Lax' as const }], storage: { user: 'john' } }
    tabs.take({ kind: 'move', id: 'move', machine: 'server', scope: SCOPE, name: 'site', left, ...RULES })
    const looked = call('tab_act', { tab: 'site', steps: [{ do: 'wait', text: 'storage: john' }] })
    expect(await answered('move')).toMatchObject({ tabs: ['site'], reply: {} })
    expect(textOf(await looked)).not.toContain('stopped')
    expect(textOf(await call('tab_look', { tab: 'site' }))).toContain('cookie: session=abc')
  })

  describe('seen elsewhere', () => {
    interface Shown {
      channel: string
      shown: TabChannel
      mirrored: number
      states: PageState[]
    }
    let seen: Shown | undefined
    let refused: unknown
    const watch = async (name: string, id = 'watch', cast = { picture: false, mirror: true }) => {
      tabs.take({ kind: 'watch', id, machine: 'server', scope: SCOPE, name, channel: 'c1', cast, ...RULES })
      return answered(id)
    }

    beforeEach(() => {
      ;[seen, refused] = [undefined, undefined]
      carry = async (channel, open) => {
        const now: Omit<Shown, 'shown'> = { channel, mirrored: 0, states: [] }
        const sink = { frame: async () => {}, mirror: async () => void now.mirrored++, files: () => {}, page: (state: PageState) => void now.states.push(state), place: () => {}, ended: () => {} }
        const shown = await open(sink).catch((error: unknown) => {
          refused = error
          throw error
        })
        seen = Object.assign(now, { shown })
      }
    })

    it('shows the tab by the channel of the hub, and gives it what the person does there', async () => {
      await call('tab_open', { url: `${local.origin}/` })
      expect(await watch('main')).toMatchObject({ tabs: ['main'], reply: {}, files: [] })
      expect(seen!.channel).toBe('c1')
      await vi.waitFor(() => expect(seen!.mirrored).toBeGreaterThan(0), 5_000)
      const box = (await came[0]!.tab.page.locator('button').boundingBox())!
      const at = { x: box.x + 5, y: box.y + 5 }
      seen!.shown.input([{ kind: 'mouse', type: 'down', ...at, clicks: 1 }, { kind: 'mouse', type: 'up', ...at, clicks: 1 }])
      await came[0]!.tab.page.getByText('Pressed').waitFor()
      await vi.waitFor(() => expect(seen!.states.at(-1)!.driver).toBe('person'), 5_000)
      expect(textOf(await call('tab_look'))).toContain('pressed "Press"')
      seen!.shown.close()
    })

    it('leaves the size to the app: the agent hears of a new one only where the tab took it', async () => {
      await call('tab_open', { url: `${local.origin}/` })
      await watch('main')
      seen!.shown.input([{ kind: 'size', width: 400, height: 700 }])
      await vi.waitFor(() => expect(sizes).toEqual(['400x700']), 5_000)
      expect(textOf(await call('tab_look'))).not.toContain('400×700')
      takesSize = true
      seen!.shown.input([{ kind: 'size', width: 400, height: 600 }])
      await vi.waitFor(() => expect(sizes).toHaveLength(2), 5_000)
      expect(textOf(await call('tab_look'))).toContain('400×600')
      // Set by the library it would be another than the view's.
      expect(came[0]!.tab.page.viewportSize()).toBeNull()
      seen!.shown.close()
    })

    it('shows no picture of a part of the page in the place of the whole', async () => {
      await call('tab_open', { url: `${local.origin}/` })
      const { page } = came[0]!.tab
      viewSize = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))
      const frames: string[] = []
      let placed = 0
      carry = async (_channel, open) => {
        const shown = await open({ frame: async ({ info }) => void frames.push(`${Math.round(info.width)}x${Math.round(info.height)}`), mirror: async () => {}, files: () => {}, page: () => {}, place: () => void placed++, ended: () => {} })
        seen = { channel: '', mirrored: 0, states: [], shown }
      }
      await watch('main', 'watch', { picture: true, mirror: false })
      await vi.waitFor(() => expect(frames).not.toEqual([]), 5_000)
      const { x, y } = (await page.locator('button').boundingBox())!
      for (const id of ['p1', 'p2', 'p3']) seen!.shown.input([{ kind: 'point', id, x: x + 5, y: y + 5 }])
      await vi.waitFor(() => expect(placed).toBe(3), 5_000)
      // A frame after them all: whatever the pictures sent has come by then.
      const before = frames.length
      await page.evaluate(() => document.body.append('later'))
      await vi.waitFor(() => expect(frames.length).toBeGreaterThan(before), 5_000)
      seen!.shown.close()
      expect([...new Set(frames)]).toEqual([`${viewSize.width}x${viewSize.height}`])
    })

    it('answers the hub though there is no such tab, or no way to show it', async () => {
      await call('tab_open', { url: `${local.origin}/` })
      expect(await watch('gone')).toMatchObject({ tabs: ['main'] })
      expect(refused).toMatchObject({ notice: { code: 'browser.noTab' } })
      carry = () => Promise.reject(new Error('no way'))
      expect(await watch('main', 'again')).toMatchObject({ tabs: ['main'] })
    })
  })

  it('tells the agent that the person closed its tab', async () => {
    await call('tab_open', { url: `${local.origin}/` })
    tabs.take({ kind: 'close', machine: 'server', scope: SCOPE, name: 'main' })
    await vi.waitFor(() => expect(came[0]!.tab.closed).toBe(true))
    const { reply, tabs: left } = await call('tab_look')
    expect(textOf({ reply } as Answer)).toContain('the person closed tab main')
    expect(left).toEqual([])
  })

  it('opens a foreign site without asking unless the hub says to ask', async () => {
    // The name leads nowhere: what is looked at is whether the person is asked.
    for (const off of [undefined, false]) {
      askForeign = off
      expect(textOf(await call('tab_open', { url: 'http://example.test/' }))).toContain('did not open')
    }
    expect(said.flatMap((each) => (each.kind === 'cards' ? each.cards : []))).toEqual([])
  })

  it('takes changed settings in the middle of a call, and those of the machine of the tab alone', async () => {
    const asks = (open: boolean) => ({ ...RULES, asks: { open, press: true, send: true, file: true } })
    await call('tab_open', { url: `${local.origin}/leads` })
    tabs.take({ kind: 'rules', machine: 'other', project: 'p', ...asks(true) })
    // The hub says nothing of asking with the call itself: only the message in the middle of it does.
    const opening = call('tab_act', { steps: [{ do: 'wait', ms: 1_500 }, { do: 'click', on: 'text=Away' }] })
    await new Promise((resolve) => setTimeout(resolve, 300))
    tabs.take({ kind: 'rules', machine: 'server', project: 'p', ...asks(true) })
    const card = await vi.waitFor(() => {
      const last = said.findLast((each): each is Extract<AppUp, { kind: 'cards' }> => each.kind === 'cards')
      expect(last?.cards).toHaveLength(1)
      return last!.cards[0]!
    }, 10_000)
    tabs.take({ kind: 'consent', id: card.id, answer: 'deny' })
    await opening
  })

  it('asks the person through the hub, and goes on with the answer', async () => {
    await call('tab_open', { url: `${local.origin}/` })
    askForeign = true
    const opening = call('tab_open', { url: 'http://example.test/' })
    const card = await vi.waitFor(() => {
      const last = said.findLast((each): each is Extract<AppUp, { kind: 'cards' }> => each.kind === 'cards')
      expect(last?.cards).toHaveLength(1)
      return last!.cards[0]!
    })
    expect(card).toMatchObject({ project: 'p', task: 'ABC-1', tab: 'main', kind: 'open' })
    tabs.take({ kind: 'consent', id: card.id, answer: 'deny' })
    expect(textOf(await opening)).toContain('did not open')
    expect(said.findLast((each) => each.kind === 'cards')).toEqual({ kind: 'cards', cards: [] })
  })

  it('closes every tab when the hub has forgotten the app', async () => {
    await call('tab_open', { url: `${local.origin}/` })
    tabs.take({ kind: 'hello', fresh: false })
    expect(came[0]!.tab.closed).toBe(false)
    tabs.take({ kind: 'hello', fresh: true })
    await vi.waitFor(() => expect(came[0]!.tab.closed).toBe(true))
    expect((await call('tab_look')).tabs).toEqual([])
  })

  describe('a tab the person opened (BTN-2473)', () => {
    let opens = 0
    const open = (path: string, name = 'tab', url = `${local.origin}${path}`) => {
      const id = `open-${++opens}`
      tabs.take({ kind: 'move', id, machine: 'server', scope: SCOPE, name, left: { url, cookies: [], storage: {} }, lasts: true, ...RULES })
      return answered(id)
    }
    const pageOf = (name: string) => came.find((each) => each.name === name)!.tab.page
    /** It is not waited for by who opens it. */
    const loaded = () => pageOf('tab').getByText('Press').waitFor()

    it("is among the tabs of its session, and of no other's", async () => {
      expect(await open('/')).toMatchObject({ tabs: ['tab'], reply: {} })
      await loaded()
      expect(textOf(await call('tab_list'))).toMatch(/^tab\b.*Start/m)
      expect(textOf(await call('tab_list', {}, { task: 'ABC-2' }))).toBe('no tab is open')
      expect(textOf(await call('tab_list', {}, { machine: 'laptop' }))).toBe('no tab is open')
    })

    it('is driven by the agent as it is, with what the person did in it', async () => {
      await open('/')
      await loaded()
      await pageOf('tab').evaluate(() => void Object.assign(window, { mine: 'kept' }))
      await call('tab_act', { tab: 'tab', steps: [{ do: 'click', on: 'text=Press' }] })
      expect(await pageOf('tab').evaluate(() => [(window as { mine?: string }).mine, document.querySelector('button')!.textContent])).toEqual(['kept', 'Pressed'])
      // The page asks for it again when it does not know that the tab is there.
      await open('/signed')
      expect(await pageOf('tab').title()).toBe('Start')
      expect(came).toHaveLength(1)
    })

    it('lives on when the hub has started anew, with the windows of its site, and the hub hears of it', async () => {
      await call('tab_open', { url: `${local.origin}/` })
      await open('/')
      await call('tab_act', { tab: 'tab', steps: [{ do: 'click', on: 'text=Another' }] })
      tabs.take({ kind: 'hello', fresh: true, keeps: true })
      expect(said.findLast(({ kind }) => kind === 'tabs')).toEqual({ kind: 'tabs', tabs: [{ machine: 'server', scope: SCOPE, names: ['tab', 'popup-1'] }] })
      await vi.waitFor(() => expect(came.map(({ name, tab }) => [name, tab.closed])).toEqual([['main', true], ['tab', false], ['popup-1', false]]))
      expect((await call('tab_look', { tab: 'tab' })).tabs).toEqual(['tab', 'popup-1'])
    })

    it('says to the hub why it did not open', async () => {
      for (let number = 1; number <= 8; number++) await call('tab_open', { url: `${local.origin}/`, tab: `t${number}` })
      expect(await open('/')).toMatchObject({ reply: { notice: { code: 'browser.tabsFull' } } })
    })
  })
})
