import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDown, AppUp, CallFile } from '../../src/browser/app-call.js'
import { bridgedBrowser, type BridgedBrowser } from '../../src/browser/bridge.fixture.js'
import { site, testEngine, type Site } from '../../src/browser/engine.fixture.js'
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
    ;[said, came, places, browsers] = [[], [], [], []]
    askForeign = undefined
    tabs = new AgentTabs({
      dir: join(dir, 'tabs'),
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

  it('keeps a file of a page for the person until its tab closes, though the session has taken it', async () => {
    await call('tab_open', { url: `${local.origin}/gives` })
    await call('tab_act', { steps: [{ do: 'click', on: 'text=Report' }] })
    const { files } = came[0]!.tab
    const [file] = files.state().saved
    expect(file).toMatchObject({ name: 'report.txt', size: 10 })
    const { path } = files.savedAt(file!.id)!
    expect(readFileSync(path, 'utf8')).toBe('the report')
    await call('tab_close')
    await vi.waitFor(() => expect(existsSync(path)).toBe(false))
  })

  it('opens a tab moved from the machine with its sign-in, and the next call waits for it', async () => {
    const left = { url: `${local.origin}/signed`, cookies: [{ name: 'session', value: 'abc', domain: '127.0.0.1', path: '/', expires: -1, httpOnly: true, secure: false, sameSite: 'Lax' as const }], storage: { user: 'john' } }
    tabs.take({ kind: 'move', id: 'move', machine: 'server', scope: SCOPE, name: 'site', left, ...RULES })
    const looked = call('tab_act', { tab: 'site', steps: [{ do: 'wait', text: 'storage: john' }] })
    expect(await answered('move')).toMatchObject({ tabs: ['site'], reply: {} })
    expect(textOf(await looked)).not.toContain('stopped')
    expect(textOf(await call('tab_look', { tab: 'site' }))).toContain('cookie: session=abc')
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
})
