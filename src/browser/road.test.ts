import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { textOfReply, toolReply, type AppAnswer, type AppAsk, type Message } from './app-call.js'
import { BrowserRoad } from './road.js'

const SCOPE = { project: 'p1', task: 'ABC-1' }
const LEFT = { url: 'http://a.test/', cookies: [], storage: { token: 'hunter2' } }
const call = (name: string, args: object = {}): Message => ({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name, arguments: args } })

describe('BrowserRoad', () => {
  let folder: string
  let road: BrowserRoad
  /** The tabs of this machine's browser, and what it was called with. */
  let here: Set<string>
  let local: Array<{ name: string; arguments: Message }>
  let asked: AppAsk[]
  /** The addresses this machine opened for the person. */
  let opened: Array<string | null>
  let answers: Array<AppAnswer | undefined>
  let busy: Promise<void>
  let logged: string[]
  /** The tabs a restart closed, and the names told to stand in the app. */
  let closed: Set<string>
  let moved: string[]

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'even-keel-road-'))
    here = new Set()
    local = []
    asked = []
    opened = []
    answers = []
    busy = Promise.resolve()
    logged = []
    closed = new Set()
    moved = []
    road = new BrowserRoad({
      local: {
        handle: async (message) => {
          const { name, arguments: args } = message.params as { name: string; arguments: Message }
          local.push({ name, arguments: args })
          const tab = (args.tab as string | undefined) ?? 'main'
          await busy
          if (name === 'tab_open') here.add(tab)
          if (name === 'tab_close') here.delete(tab)
          return toolReply(message.id, name === 'tab_list' ? (here.size === 0 ? 'no tab is open' : ['data', ...here].join('\n')) : `here: ${name} ${tab}`)
        },
      },
      app: async (ask) => {
        asked.push(ask as AppAsk)
        return answers.shift()
      },
      leave: async ({ name }) => {
        here.delete(name)
        return LEFT
      },
      openFor: async ({ name }, url) => {
        here.add(name)
        opened.push(url)
        return name
      },
      folder: () => folder,
      fileAddress: async (_, file) => `http://127.0.0.1:4000/x/${file}`,
      personFile: async (_, file) => `http://a.localhost:4000/${file}`,
      has: async (_, name) => here.has(name),
      lost: async (_, name) => closed.has(name),
      inApp: (_, names) => void moved.push(...names),
      unshown: async (_, files) => files.filter((file) => !here.has(file)).map((file) => ({ path: `/work/${file}`, file, address: `http://token.localhost:4000/${file}` })),
      log: (line) => logged.push(line),
    })
  })
  afterEach(() => rmSync(folder, { recursive: true, force: true }))

  const inApp = (text: string, tabs: string[] = ['main'], files: { path: string; data: string }[] = []): AppAnswer => ({ at: 'app', reply: toolReply(7, text), tabs, files })
  const said = async (message: Message) => textOfReply((await road.handle(message, SCOPE))!)
  const openInApp = async (tab = 'main') => {
    answers.push(inApp('the page', [tab]))
    await road.handle(call('tab_open', { url: 'http://a.test', tab }), SCOPE)
    asked.length = 0
  }

  it('keeps to this machine with a tab a restart closed, and lets go of one that stands in the app (BTN-2592)', async () => {
    closed.add('main')
    expect(await said(call('tab_look', {}))).toBe('here: tab_look main')
    expect(await said(call('tab_open', { url: 'http://a.test' }))).toBe('here: tab_open main')
    expect(asked).toEqual([])

    answers.push(inApp('the page', ['two']))
    await road.handle(call('tab_open', { url: 'http://a.test', tab: 'two', where: 'app' }), SCOPE)
    expect(moved).toEqual(['two'])
  })

  it('opens a new tab where the hub says and names the place', async () => {
    answers.push(inApp('the page'))
    expect(await said(call('tab_open', { url: 'http://a.test' }))).toBe("The tab is open in the user's desktop app, on their computer.\nthe page")
    expect(asked[0]).toMatchObject({ want: 'any', scope: SCOPE })
    expect(local).toEqual([])

    answers.push({ at: 'machine', why: 'elsewhere', tabs: ['main'] })
    expect(await said(call('tab_open', { url: 'http://a.test', tab: 'two' }))).toMatch(/^The tab is open in the browser of this machine: .*\nhere: tab_open two$/)
    // The first tab is still known to be in the app.
    answers.push(inApp('changed'))
    expect(await said(call('tab_act', { steps: [{ do: 'back' }] }))).toBe('changed')
  })

  it('opens it on this machine without asking when the agent wants it so, or the hub is away', async () => {
    expect(await said(call('tab_open', { url: 'http://a.test', where: 'machine' }))).toContain('here: tab_open main')
    expect(asked).toEqual([])
    expect(local[0]!.arguments).toEqual({ url: 'http://a.test' })
    answers.push(undefined)
    expect(await said(call('tab_open', { url: 'http://a.test', tab: 'two', where: 'app' }))).toMatch(/^The tab is open in the browser of this machine: Even Keel's hub does not answer/)
    expect(await said(call('tab_open', { url: 'http://a.test', where: 'moon' }))).toBe('where is app or machine')
  })

  it('logs each call of a tool: the tab, how long, how it ended, with the first line of a refusal (BTN-2573)', async () => {
    await said(call('tab_open', { url: 'http://a.test/?t=hunter2', where: 'machine' }))
    await said(call('tab_open', { url: 'http://a.test', where: 'moon', tab: 'two' }))
    expect(logged.map((line) => line.replace(/\d+ ms/, 'N ms'))).toEqual([
      'tab: p1 ABC-1 main: call tab_open where=machine, N ms: ok',
      'tab: p1 ABC-1 two: call tab_open where=moon, N ms: failed: where is app or machine',
    ])
  })

  it('says why a new tab is on this machine when nobody asked for the app (BTN-2572)', async () => {
    answers.push({ at: 'machine', why: 'elsewhere', tabs: [] }, { at: 'machine', why: 'away', tabs: [] }, undefined)
    expect(await said(call('tab_open', { url: 'http://a.test' }))).toMatch(/^The tab is open in the browser of this machine: the user's last message in this chat did not come from their desktop app/)
    expect(await said(call('tab_open', { url: 'http://a.test', tab: 'two' }))).toMatch(/^The tab is open in the browser of this machine: the user's desktop app is not connected/)
    expect(await said(call('tab_open', { url: 'http://a.test', tab: 'three' }))).toMatch(/^The tab is open in the browser of this machine: Even Keel's hub does not answer/)
  })

  it('says why the app the agent wanted has no tab', async () => {
    answers.push({ at: 'machine', why: 'locked', tabs: [] })
    expect(await said(call('tab_open', { url: 'http://a.test', where: 'app' }))).toMatch(/locked or asleep\.\nhere: tab_open main$/)
  })

  it('moves a tab of one name to the other place', async () => {
    await road.handle(call('tab_open', { url: 'http://a.test', where: 'machine' }), SCOPE)
    answers.push(inApp('the page'))
    await road.handle(call('tab_open', { url: 'http://a.test', where: 'app' }), SCOPE)
    expect(here).toEqual(new Set())

    answers.push(inApp('closed', []))
    await road.handle(call('tab_open', { url: 'http://a.test', where: 'machine' }), SCOPE)
    expect(asked.at(-1)!.message.params).toEqual({ name: 'tab_close', arguments: { tab: 'main' } })
    expect(await said(call('tab_look'))).toBe('here: tab_look main')
  })

  it('keeps a tab of this machine on it', async () => {
    await road.handle(call('tab_open', { url: 'http://a.test', where: 'machine' }), SCOPE)
    await openInApp('two')
    expect(await said(call('tab_open', { url: 'http://b.test' }))).toBe('here: tab_open main')
    expect(await said(call('tab_look'))).toBe('here: tab_look main')
    expect(asked).toEqual([])
  })

  it('sends the calls of a tab in the app there, a window its page has just opened too', async () => {
    await openInApp()
    answers.push(inApp('changed', ['main', 'popup-1']), inApp('the window', ['main', 'popup-1']))
    expect(await said(call('tab_act', { steps: [{ do: 'back' }] }))).toBe('changed')
    expect(await said(call('tab_look', { tab: 'popup-1' }))).toBe('the window')
    expect(asked.map(({ want }) => want)).toEqual(['known', 'known'])
    await road.handle(call('tab_grid', { url: 'http://a.test' }), SCOPE)
    expect(local.map(({ name }) => name)).toEqual(['tab_grid'])
  })

  it('says what to do when the app is of a version that cannot leave a tab (BTN-2714)', async () => {
    await openInApp()
    answers.push({ at: 'app', reply: toolReply(7, 'there is no tool tab_leave', true), tabs: ['main'], files: [] })
    const reply = (await road.handle(call('tab_leave'), SCOPE))!
    expect(textOfReply(reply)).toBe("the user's desktop app is of a version that cannot leave them a tab, so nothing was changed: ask them to update the app, or to sign in or pass the captcha in the tab as it stands")
    expect((reply.result as { isError?: boolean }).isError).toBe(true)
  })

  it.each([
    ['the app went in the middle', { at: 'lost', tabs: [] } as AppAnswer, 'was not repeated. The tab is gone'],
    ['the app was gone before', { at: 'machine', why: 'away', tabs: [] } as AppAnswer, 'nothing was done, and the tab is gone'],
  ])('tells the agent, does nothing twice and opens the next address here: %s', async (_, answer, text) => {
    await openInApp()
    answers.push(answer)
    const reply = (await road.handle(call('tab_act', { steps: [{ do: 'click', on: 'e1' }] }), SCOPE))!
    expect(textOfReply(reply)).toContain(text)
    expect((reply.result as { isError?: boolean }).isError).toBe(true)
    expect([asked.length, local.length]).toEqual([1, 0])
    answers.push({ at: 'machine', why: 'away', tabs: [] })
    expect(await said(call('tab_open', { url: 'http://a.test' }))).toContain('here: tab_open main')
  })

  it('says once that the user moved the tab, and does no step meant for the page before', async () => {
    here.add('main')
    answers.push(inApp(''), inApp('the page anew'), inApp('changed'))
    await road.move({ project: 'p1', task: 'ABC-1', name: 'main' }, 'app-1')
    expect(asked.shift()).toEqual({ app: 'app-1', scope: SCOPE, name: 'main', left: LEFT })
    const reply = (await road.handle(call('tab_act', { steps: [{ do: 'click', on: 'e5' }] }), SCOPE))!
    expect(asked[0]!.message.params).toEqual({ name: 'tab_look', arguments: { tab: 'main' } })
    expect(textOfReply(reply)).toMatch(/^The user moved this tab.*fields are empty.*refs.*Nothing of this call was done.*\nthe page anew$/s)
    expect((reply.result as { isError?: boolean }).isError).toBe(true)
    expect(await said(call('tab_act', { steps: [{ do: 'click', on: 'e2' }] }))).toBe('changed')
  })

  it('tells of the move in the answer of the call that was at work, and repeats nothing', async () => {
    await road.handle(call('tab_open', { url: 'http://a.test', where: 'machine' }), SCOPE)
    let end!: () => void
    busy = new Promise((resolve) => (end = resolve))
    const at = road.handle(call('tab_act', { steps: [{ do: 'back' }] }), SCOPE)
    answers.push(inApp(''))
    await road.move({ project: 'p1', task: 'ABC-1', name: 'main' }, 'app-1')
    end()
    expect(textOfReply((await at)!)).toMatch(/^The user moved this tab.*\nhere: tab_act main$/s)
    expect(asked).toHaveLength(1)
  })

  it('gives the tab back to this machine when the app did not take it', async () => {
    here.add('main')
    answers.push({ at: 'machine', why: 'away', tabs: [] })
    await expect(road.move({ project: 'p1', task: 'ABC-1', name: 'main' }, 'app-1')).rejects.toMatchObject({ notice: { code: 'browser.notMoved' } })
    expect(await said(call('tab_look'))).toBe('here: tab_look main')
    expect([...road.callers()]).toEqual([])
  })

  describe('a tab the person opens in their app (BTN-2473)', () => {
    const WHO = { project: 'p1', task: 'ABC-1' }
    const open = (name = '', url: string | null = 'https://example.com/', taken: string[] = []) => road.openFor({ ...WHO, name }, url, { app: 'app-1', taken })

    it('goes to the app at once with its address alone, and the agent drives it there', async () => {
      answers.push(inApp('', ['tab']))
      expect(await open()).toBe('tab')
      expect(asked.shift()).toEqual({ app: 'app-1', scope: SCOPE, name: 'tab', left: { url: 'https://example.com/', cookies: [], storage: {} }, lasts: true })
      answers.push(inApp('changed', ['tab']))
      expect(await said(call('tab_act', { tab: 'tab', steps: [{ do: 'back' }] }))).toBe('changed')
      expect(local).toEqual([])
    })

    it('takes a name that is free on the machine, in the app and at the hub', async () => {
      here.add('tab')
      await openInApp('tab-2')
      answers.push(inApp('', ['tab-2', 'tab-4']))
      expect(await open('', null, ['tab-3'])).toBe('tab-4')
      answers.push(inApp('', ['tab-2']))
      expect(await open('tab-2')).toBe('tab-2')
    })

    it('stands on this machine under the same free name when the app is away', async () => {
      answers.push({ at: 'machine', why: 'away', tabs: [] })
      expect(await open('', null, ['tab'])).toBe('tab-2')
      expect(here).toEqual(new Set(['tab-2']))
    })

    it('takes a tab that stands on this machine with what it holds (BTN-2572)', async () => {
      here.add('main')
      answers.push(inApp('', ['main']))
      expect(await open('main')).toBe('main')
      expect(asked).toEqual([{ app: 'app-1', scope: SCOPE, name: 'main', left: LEFT }])
      expect(here).toEqual(new Set())
    })

    it('says why the app did not open it', async () => {
      const reply = { notice: { code: 'browser.tabsFull', params: { limit: 8 } } }
      answers.push({ at: 'app', reply, tabs: [], files: [] })
      await expect(open()).rejects.toMatchObject({ notice: { code: 'browser.tabsFull' } })
      answers.push({ at: 'app', reply: {}, tabs: [], files: [] })
      await expect(open()).rejects.toMatchObject({ notice: { code: 'browser.tabNotOpened' } })
      expect(here).toEqual(new Set())
    })
  })

  it('finds a tab in the app that this machine has not heard of, in the list and by a call (BTN-2473)', async () => {
    answers.push(inApp('data\ntab — A', ['tab']))
    expect(await said(call('tab_list'))).toContain("tab — A (in the user's desktop app)")
    here.add('main')
    answers.push(inApp('the page', ['tab-2']))
    expect(await said(call('tab_look', { tab: 'tab-2' }))).toBe('the page')
    expect(asked.at(-1)).toMatchObject({ want: 'known' })
  })

  it('asks the hub nothing about a tab of this machine, and leaves an unknown one to its browser (BTN-2473)', async () => {
    here.add('main')
    expect(await said(call('tab_look'))).toBe('here: tab_look main')
    expect(asked).toEqual([])
    answers.push({ at: 'machine', why: 'away', tabs: [] })
    expect(await said(call('tab_look', { tab: 'nowhere' }))).toBe('here: tab_look nowhere')
  })

  it('knows its tabs in the app after the hub was away for a moment', async () => {
    await openInApp()
    answers.push(undefined, inApp('changed'))
    expect(await said(call('tab_look'))).toContain('does not answer')
    expect(await said(call('tab_look'))).toBe('changed')
  })

  it('lists the tabs of both places', async () => {
    expect(await said(call('tab_list'))).toBe('no tab is open')
    await openInApp('two')
    answers.push(inApp('data\ntwo — A', ['two']))
    expect(await said(call('tab_list'))).toBe("data\ntwo — A (in the user's desktop app)")
    here.add('main')
    answers.push(inApp('data\ntwo — A', ['two']))
    expect(await said(call('tab_list'))).toBe("data\nmain\ntwo — A (in the user's desktop app)")
  })

  it('sends the files of a step with the call, and none from outside the folder', async () => {
    await openInApp()
    mkdirSync(join(folder, 'pictures'))
    writeFileSync(join(folder, 'pictures', 'cat.txt'), 'meow')
    answers.push(inApp('attached'))
    const steps = [{ do: 'click', on: 'e1' }, { do: 'attach', on: 'e2', files: [join(folder, 'pictures', 'cat.txt')] }]
    await road.handle(call('tab_act', { steps }), SCOPE)
    expect(asked[0]!.files).toEqual([{ path: 'pictures/cat.txt', data: Buffer.from('meow').toString('base64') }])
    expect((asked[0]!.message.params as { arguments: unknown }).arguments).toEqual({ steps: [steps[0], { do: 'attach', on: 'e2', files: ['pictures/cat.txt'] }] })
    expect(await said(call('tab_act', { steps: [{ do: 'attach', on: 'e2', files: ['../other.txt'] }] }))).toContain("outside this session's folder")
    expect(asked).toHaveLength(1)
  })

  it('puts the files of the pages into the folder and names them as they are called there', async () => {
    await openInApp()
    mkdirSync(join(folder, '.temp', 'downloads'), { recursive: true })
    writeFileSync(join(folder, '.temp', 'downloads', 'bill.pdf'), 'mine')
    answers.push(inApp("downloaded .temp/downloads/bill.pdf in the session's folder, 3 bytes", ['main'], [{ path: '.temp/downloads/bill.pdf', data: Buffer.from('new').toString('base64') }]))
    const text = await said(call('tab_look'))
    const name = /downloaded \.temp\/downloads\/(.+) in the session's folder/.exec(text)![1]!
    expect(name).not.toBe('bill.pdf')
    expect(readFileSync(join(folder, '.temp', 'downloads', name), 'utf8')).toBe('new')
    expect(readFileSync(join(folder, '.temp', 'downloads', 'bill.pdf'), 'utf8')).toBe('mine')
  })

  describe('the files no tab shows (BTN-2574)', () => {
    const unshown = async (...files: string[]) => (await road.unshown(SCOPE, files)).map(({ file }) => file)

    it('leaves out those of a tab here, and asks the app only about the rest', async () => {
      here.add('a.html')
      expect(await unshown('a.html')).toEqual([])
      expect(asked).toEqual([])
      answers.push({ at: 'machine', why: 'away', tabs: [] })
      expect(await road.unshown(SCOPE, ['a.html', 'b.htm'])).toEqual([{ path: '/work/b.htm', file: 'b.htm' }])
      expect(asked).toMatchObject([{ want: 'known', scope: SCOPE, message: { params: { name: 'tab_list' } } }])
    })

    it('leaves out those of a tab in the app, by the whole address', async () => {
      answers.push(inApp('data\nmain: http://token.localhost:4000/b.html#top "B"'))
      expect(await unshown('b.html', 'b.htm')).toEqual(['b.htm'])
    })

    it('names none while the app cannot be asked', async () => {
      expect(await unshown('b.html')).toEqual([])
      answers.push({ at: 'lost', tabs: [] })
      expect(await unshown('b.html')).toEqual([])
    })
  })

  describe('a tab the person opens again (BTN-2566)', () => {
    const MAIN = { project: 'p1', task: 'ABC-1', name: 'main' }

    it('answers on this machine at once, though it stood in the app before', async () => {
      await openInApp()
      expect(await road.openFor(MAIN, 'http://a.test', undefined)).toBe('main')
      expect(await said(call('tab_look'))).toBe('here: tab_look main')
      expect(asked).toEqual([])
    })

    it('opens a page file in the app, or here, by the address this machine serves it at', async () => {
      answers.push(inApp('', ['main']))
      expect(await road.openFor(MAIN, null, { app: 'app-1', taken: [] }, 'out/a.html')).toBe('main')
      expect(asked[0]).toMatchObject({ app: 'app-1', name: 'main', left: { url: 'http://a.localhost:4000/out/a.html' } })
      await road.openFor(MAIN, null, undefined, 'out/a.html')
      expect(opened).toEqual(['http://a.localhost:4000/out/a.html'])
    })
  })

  it('opens a page file in the app by the address this machine serves it at', async () => {
    answers.push(inApp('the page'))
    await road.handle(call('tab_open', { file: 'index.html' }), SCOPE)
    expect((asked[0]!.message.params as { arguments: unknown }).arguments).toEqual({ url: 'http://127.0.0.1:4000/x/index.html' })
  })
})
