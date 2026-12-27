import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { descendantsOf, isAlive } from '../claude/tree.js'
import { processStartedAt } from '../codex/process.js'
import { ALL_FREE, site, testEngine, type Site } from './engine.fixture.js'
import { casesOf } from './grid.js'
import { Browsers, IDLE_MS, TABS_EACH, type BrowsersDeps, type Caller } from './host.js'
import { RunningBrowsers } from './left.js'
import { stepsOf } from './steps.js'

const engine = testEngine()
const ONE: Caller = { project: 'p1', task: 'ABC-1' }
const TWO: Caller = { project: 'p1', task: 'ABC-2' }

describe.skipIf(engine === undefined)('Browsers', { timeout: 30_000 }, () => {
  let polls = 0
  let local: Site
  let dir: string
  let now: number
  let live: Set<string> | undefined
  let browsers: Browsers
  const log: string[] = []
  const make = (own?: BrowsersDeps['engine']) =>
    new Browsers({
      ...ALL_FREE,
      dir,
      env: () => process.env,
      live: () => live,
      log: (line) => log.push(line),
      onChange: () => {},
      now: () => now,
      engine: own ?? { ready: async () => engine!, want: () => {}, problem: () => undefined, installed: () => engine, close: async () => {} },
    })
  /** The browser's process and all under it. */
  const processes = async (project = 'p1'): Promise<number[]> => {
    const file = join(dir, 'running', `${project}.json`)
    await vi.waitFor(() => expect(existsSync(file)).toBe(true), 5_000)
    const { pid } = JSON.parse(readFileSync(file, 'utf8')) as { pid: number }
    const under = (await descendantsOf({ pid }, () => {})) ?? []
    expect(under.length).toBeGreaterThan(0)
    return [pid, ...under.map((each) => each.pid)]
  }
  const gone = (pids: number[]) => vi.waitFor(() => expect(pids.filter((pid) => isAlive(pid))).toEqual([]), 5_000)
  const act = (caller: Caller, ...steps: unknown[]) => browsers.act(caller, 'main', stepsOf(steps))

  beforeAll(async () => {
    local = await site({
      '/': '<title>Start</title><h1>Start</h1>',
      '/in': (_req, res) => res.writeHead(200, { 'content-type': 'text/html', 'set-cookie': ['kept=1; Max-Age=86400', 'session=1'] }).end('<h1>Signed in</h1>'),
      '/who': (req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(`<p>cookies: ${(req.headers.cookie ?? 'none').split('; ').sort().join(', ')}</p>`),
      '/opens': '<title>Opens</title><a href="/" target="_blank" rel="opener">With opener</a><br><a href="/" target="_blank" rel="noopener">Without opener</a><br><a href="/polls">Polling</a><br><a href="/slow" target="_blank">Slow</a>',
      '/slow': (_req, res) => void setTimeout(() => res.writeHead(200, { 'content-type': 'text/html' }).end('<h1>Came late</h1>'), 1_000),
      '/polls': "<script>setInterval(() => fetch('/poll'), 30)</script>",
      '/poll': (_req, res) => (polls++, res.end()),
    })
  })
  afterAll(() => local.close())
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'even-keel-browser-'))
    now = 1_000_000
    live = new Set(['ABC-1', 'ABC-2', 'chat-1'])
    log.length = 0
    browsers = make()
  })
  afterEach(async () => {
    await browsers.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })

  it('shows a session only its own tabs', async () => {
    await browsers.open(ONE, 'main', `${local.origin}/`)
    expect(await browsers.list(ONE)).toEqual([`main: ${local.origin}/ "Start"`])
    expect(await browsers.list(TWO)).toEqual([])
    expect(await browsers.list({ project: 'p2', task: 'ABC-1' })).toEqual([])
    expect(await browsers.list({ project: 'p1', chat: 'ABC-1' })).toEqual([])
    await expect(browsers.look(TWO, 'main', {})).rejects.toThrow('there is no tab main (none is open)')
    await expect(browsers.act(TWO, 'main', stepsOf([{ do: 'reload' }]))).rejects.toThrow('there is no tab main')
    await expect(browsers.shot(TWO, 'main', {})).rejects.toThrow('there is no tab main')
    await expect(browsers.motion(TWO, 'main', { start: undefined, again: undefined, on: undefined, ms: 100 })).rejects.toThrow('there is no tab main')
    await expect(browsers.closeTab(TWO, 'main')).rejects.toThrow('there is no tab main')
    await browsers.open(TWO, 'main', `${local.origin}/opens`)
    expect(await browsers.look(ONE, 'main', {})).toContain('"Start"')
  })

  it.each([{ project: 'p1' }, { project: '../p1', task: 'ABC-1' }, { project: '', task: 'ABC-1' }])('refuses a caller it cannot name: %j', async (caller) => {
    await expect(browsers.open(caller, 'main', `${local.origin}/`)).rejects.toThrow(/names no project|names neither/)
    await expect(browsers.list(caller)).rejects.toThrow()
    expect(existsSync(join(dir, 'profiles'))).toBe(false)
  })

  it('closes an idle tab, then the browser that stood as long with none, its sign-ins kept', async () => {
    await browsers.open(ONE, 'main', `${local.origin}/in`)
    const pids = await processes()
    now += IDLE_MS - 1
    await browsers.sweep()
    await browsers.look(ONE, 'main', {})
    now += IDLE_MS - 1
    await browsers.sweep()
    expect(await browsers.list(ONE)).toHaveLength(1)
    now += 1
    await browsers.sweep()
    expect(await browsers.list(ONE)).toEqual([])
    now += IDLE_MS - 1
    await browsers.sweep()
    expect(await processes()).toContain(pids[0])
    now += 1
    await browsers.sweep()
    await gone(pids)
    expect(readdirSync(join(dir, 'running'))).toEqual([])
    expect(await browsers.open(ONE, 'main', `${local.origin}/who`)).toContain('cookies: kept=1, session=1')
  })

  it('starts ahead of the first tab, and stands for as long as it is asked to (BTN-2476)', async () => {
    browsers.warm('p1')
    const pids = await processes()
    now += IDLE_MS - 1
    browsers.warm('p1')
    now += IDLE_MS - 1
    await browsers.sweep()
    await browsers.open(ONE, 'main', `${local.origin}/`)
    expect(await processes()).toContain(pids[0])
    expect(log.filter((line) => line.includes('started'))).toEqual([expect.stringMatching(/^browser: p1: started, pid \d+, in \d+ ms \(process \d+ ms, connection \d+ ms, downloads \d+ ms, gate \d+ ms, cookies \d+ ms; the event loop was \d+ ms late on average, \d+ ms at most\)$/)])
  })

  it('starts nothing ahead without the engine, nor for a name that is no project', async () => {
    const ready = vi.fn(async () => engine!)
    await browsers.close()
    browsers = make({ ready, want: () => {}, problem: () => undefined, installed: () => undefined, close: async () => {} })
    browsers.warm('p1')
    await browsers.close()
    browsers = make({ ready, want: () => {}, problem: () => undefined, installed: () => engine, close: async () => {} })
    browsers.warm('../p1')
    await browsers.sweep()
    expect(ready).not.toHaveBeenCalled()
  })

  it('leaves an idle tab the person opened, which opens no second time (BTN-2473)', async () => {
    const TAB = { ...ONE, name: 'tab' }
    expect(await browsers.openFor(TAB, `${local.origin}/`, { lasts: true })).toBe('tab')
    await browsers.open(ONE, 'main', `${local.origin}/`)
    await browsers.look(ONE, 'tab', {})
    now += IDLE_MS
    await browsers.sweep()
    expect(await browsers.openFor(TAB, `${local.origin}/who`, { lasts: true })).toBe('tab')
    expect(await browsers.list(ONE)).toEqual([`tab: ${local.origin}/ "Start"`])
  })

  it('closes the tabs of an ended session after two looks, and nothing while the sessions are not read', async () => {
    await browsers.open(ONE, 'main', `${local.origin}/`)
    await browsers.open(TWO, 'main', `${local.origin}/`)
    live = undefined
    await browsers.sweep()
    await browsers.sweep()
    live = new Set(['ABC-2'])
    await browsers.sweep()
    expect(await browsers.list(ONE)).toHaveLength(1)
    await browsers.sweep()
    expect(await browsers.list(ONE)).toEqual([])
    expect(await browsers.list(TWO)).toHaveLength(1)
  })

  it('leaves no process after a stop, and starts none after it', async () => {
    await browsers.open(ONE, 'main', `${local.origin}/`)
    const pids = await processes()
    await browsers.close()
    await gone(pids)
    await expect(browsers.open(ONE, 'main', `${local.origin}/`)).rejects.toThrow('Even Keel is stopping')
  })

  it('starts another browser after a crash', async () => {
    await browsers.open(ONE, 'main', `${local.origin}/`)
    const pids = await processes()
    process.kill(pids[0]!, 'SIGKILL')
    await gone(pids)
    await vi.waitFor(() => expect(log.join('\n')).toContain('it stopped by itself'))
    // Told after the browser is known to be gone, not at once: the tab is still to be there.
    await vi.waitFor(() => expect(browsers.look(ONE, 'main', {})).rejects.toThrow('its browser crashed, and tab main closed with it'), 5_000)
    expect(await browsers.open(ONE, 'main', `${local.origin}/`)).toContain('"Start"')
  })

  it('keeps the sign-ins over a close, by project, until signed out everywhere', async () => {
    await browsers.open(ONE, 'main', `${local.origin}/in`)
    await browsers.close()
    browsers = make()
    expect(await browsers.open(TWO, 'main', `${local.origin}/who`)).toContain('cookies: kept=1, session=1')
    expect(await browsers.open({ project: 'p2', task: 'ABC-1' }, 'main', `${local.origin}/who`)).toContain('cookies: none')
    await browsers.signOut('p1')
    expect(existsSync(join(dir, 'profiles', 'p1'))).toBe(false)
    expect(await browsers.open(TWO, 'main', `${local.origin}/who`)).toContain('cookies: none')
    await browsers.signOut('../profiles')
    expect(existsSync(join(dir, 'profiles', 'p2'))).toBe(true)
  })

  it('takes a grid with no tab open, with the sign-ins only where asked, and closes the browser after it', async () => {
    await browsers.open(ONE, 'main', `${local.origin}/in`)
    await browsers.closeTab(ONE, 'main')
    const steps = (text: string) => stepsOf([{ do: 'wait', text, ms: 1_000 }])
    const { pictures, text } = await browsers.grid(ONE, { url: `${local.origin}/who`, cases: casesOf([{ signedIn: true }]), steps: steps('kept=1') })
    expect(pictures).toHaveLength(1)
    expect(text).toContain('1 case on 1 sheet; no errors')
    expect((await browsers.grid(ONE, { url: `${local.origin}/who`, cases: casesOf([{}]), steps: steps('cookies: none') })).text).toContain('no errors')
    expect(await browsers.list(ONE)).toEqual([])
    const pids = await processes()
    now += IDLE_MS
    await browsers.sweep()
    await gone(pids)
    await expect(browsers.grid(ONE, { url: 'file:///etc/hosts', cases: casesOf([{}]), steps: [] })).rejects.toThrow('only http and https')
  })

  it.each(['With opener', 'Without opener'])('gives the session a tab the page opened: %s', async (link) => {
    await browsers.open(ONE, 'main', `${local.origin}/opens`)
    const { text } = await act(ONE, { do: 'click', on: `text=${link}` })
    expect(text).toContain('the page opened a new tab: popup-1')
    expect(await browsers.look(ONE, 'popup-1', {})).toContain('heading "Start"')
    expect(await browsers.list(TWO)).toEqual([])
  })

  it('waits for a tab the page opened whose address answers late', async () => {
    await browsers.open(ONE, 'main', `${local.origin}/opens`)
    expect((await act(ONE, { do: 'click', on: 'text=Slow' })).text).toContain('the page opened a new tab: popup-1')
    expect(await browsers.look(ONE, 'popup-1', {})).toContain('heading "Came late"')
  })

  it('closes a page no session can reach: one opened with Ctrl, Cmd on a Mac, is nobody’s popup', async () => {
    polls = 0
    await browsers.open(ONE, 'main', `${local.origin}/opens`)
    await act(ONE, { do: 'press', on: 'text=Polling', text: 'ControlOrMeta+Enter' })
    // Followed in the same tab, the link would poll on whatever the sweep does.
    expect(await browsers.list(ONE)).toEqual([`main: ${local.origin}/opens "Opens"`])
    await vi.waitFor(() => expect(polls).toBeGreaterThan(2), 5_000)
    await browsers.sweep()
    await vi.waitFor(async () => {
      const before = polls
      await new Promise((resolve) => setTimeout(resolve, 200))
      expect(polls).toBe(before)
    }, 5_000)
    expect(await browsers.list(ONE)).toHaveLength(1)
  })

  it('refuses one tab too many, and closes one the page opens past the limit', async () => {
    for (let index = 1; index < TABS_EACH; index++) await browsers.open(ONE, `t${index}`, 'about:blank')
    await browsers.open(ONE, 'main', `${local.origin}/opens`)
    await expect(browsers.open(ONE, 'more', 'about:blank')).rejects.toThrow(`at most ${TABS_EACH} tabs`)
    expect((await act(ONE, { do: 'click', on: 'text=With opener' })).text).toContain('the page opened one more tab, which was closed')
    expect(await browsers.list(ONE)).toHaveLength(TABS_EACH)
    await browsers.closeTab(ONE, 't1')
    await browsers.open(ONE, 'more', 'about:blank')
  })

  it('tells the life of a tab, a line an event, with nothing of what may hold a token (BTN-2573)', async () => {
    const tabLines = () => log.filter((line) => line.startsWith('tab: '))
    await browsers.open(ONE, 'main', `${local.origin}/?token=hunter2#secret`)
    await browsers.closeTab(ONE, 'main')
    await browsers.openFor({ ...ONE, name: 'tab' }, null, { lasts: true })
    await browsers.closeFor({ ...ONE, name: 'tab' })
    expect(tabLines()).toEqual([
      `tab: p1 ABC-1 main: opened on the machine by the session: ${local.origin}/`,
      'tab: p1 ABC-1 main: closed by the session',
      'tab: p1 ABC-1 tab: opened on the machine by the person: empty',
      'tab: p1 ABC-1 tab: closed by the person',
    ])
  })

  it('still says the person closed a tab once the browser itself is gone (BTN-2566)', async () => {
    await browsers.open(ONE, 'main', 'about:blank')
    await browsers.closeFor({ ...ONE, name: 'main' })
    now += IDLE_MS
    await browsers.sweep()
    await expect(browsers.look(ONE, 'main', {})).rejects.toThrow('the person closed tab main (none is open)')
    await browsers.open(ONE, 'main', 'about:blank')
    await browsers.closeTab(ONE, 'main')
    await expect(browsers.look(ONE, 'main', {})).rejects.toThrow('there is no tab main')
  })

  it('says why a tab nobody closed is gone: idle, its session ended, the browser closed, the page itself', async () => {
    const closed = () => log.filter((line) => line.startsWith('tab: ') && line.includes(': closed'))
    await browsers.open(ONE, 'main', 'about:blank')
    now += IDLE_MS
    await browsers.sweep()
    await browsers.open(TWO, 'main', 'about:blank')
    live = new Set(['ABC-1'])
    await browsers.sweep()
    await browsers.sweep()
    await browsers.open(ONE, 'two', `${local.origin}/opens`)
    await browsers.act(ONE, 'two', stepsOf([{ do: 'click', on: 'text=With opener' }]))
    await browsers.close()
    expect(closed()).toEqual([
      `tab: p1 ABC-1 main: closed: idle for ${IDLE_MS / 60_000} minutes`,
      'tab: p1 ABC-2 main: closed: its session ended',
      'tab: p1 ABC-1 two: closed: the browser was closed',
      'tab: p1 ABC-1 popup-1: closed: the browser was closed',
    ])
    expect(log).toContain('tab: p1 ABC-1 popup-1: opened on the machine by the page, from tab two')
  })
})

describe('RunningBrowsers', { timeout: 30_000 }, () => {
  let dir: string
  beforeEach(() => (dir = mkdtempSync(join(tmpdir(), 'even-keel-left-'))))
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('ends a browser an earlier service left, and no process that only has its pid', async () => {
    const sleeper = () => spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60_000)'], { stdio: 'ignore' })
    const [left, foreign] = [sleeper(), sleeper()]
    try {
      const running = new RunningBrowsers(dir, () => {})
      await running.write('p1', left.pid!)
      const startedAt = (await processStartedAt(foreign.pid!))! - 60_000
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, 'p2.json'), JSON.stringify({ pid: foreign.pid, startedAt }))
      writeFileSync(join(dir, 'p3.json'), 'broken')
      await running.killLeft()
      await vi.waitFor(() => expect(isAlive(left.pid)).toBe(false), 5_000)
      expect(isAlive(foreign.pid)).toBe(true)
      expect(readdirSync(dir)).toEqual([])
    } finally {
      left.kill('SIGKILL')
      foreign.kill('SIGKILL')
    }
  })
})
