import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Page } from 'playwright-core'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { bridgedBrowser, type BridgedBrowser } from './bridge.fixture.js'
import { ALL_FREE, site, testEngine, type Site } from './engine.fixture.js'
import { Browsers, TABS_EACH, type BrowsersDeps, type Caller } from './host.js'
import type { AsideHooks, AsideView } from './host-types.js'
import { stepsOf } from './steps.js'
import type { Tab } from './tab.js'

const engine = testEngine()
const ONE: Caller = { project: 'p1', task: 'ABC-1' }

const targetOf = async (page: Page): Promise<string> => {
  const cdp = await page.context().newCDPSession(page)
  try {
    return (await cdp.send('Target.getTargetInfo')).targetInfo.targetId
  } finally {
    void cdp.detach().catch(() => {})
  }
}

describe.skipIf(engine === undefined)('a tab left to the person in the desktop app (BTN-2714)', { timeout: 30_000 }, () => {
  let local: Site
  let real: BridgedBrowser
  let dir: string
  let app: Browsers
  let now: number
  /** The tabs as the host names them, the newest of each name. */
  let tabs: Map<string, Tab>
  let targets: Map<Tab, string>
  /** What `leaves` was given, by the name of the tab. */
  let left: Map<string, { hooks: AsideHooks; closed: boolean; gone(byPerson?: boolean): void }>
  let owned: string[]

  /** A left view of the fixture's browser, as the app gives one. */
  const viewOf = (target: string, released: Promise<unknown>, state: { closed: boolean; gone(byPerson?: boolean): void }): AsideView => ({
    url: () => `${local.origin}/`,
    title: () => 'Start',
    label: () => null,
    back: async (context) => {
      await released
      const page = context.waitForEvent('page')
      await real.regain(target)
      return page
    },
    close: () => {
      state.closed = true
      void released.then(() => real.closeTarget(target))
    },
    onClosed: (listener) => {
      state.gone = listener
    },
  })

  const make = (more: Partial<BrowsersDeps> = {}): Browsers => {
    const none = async () => Promise.reject(new Error('the app launches no browser'))
    return new Browsers({
      ...ALL_FREE,
      dir,
      env: () => process.env,
      live: () => new Set(['ABC-1']),
      log: () => {},
      onChange: () => {},
      now: () => now,
      context: async (_project, artifactsDir) => (await chromium.connectOverCDP(real.bridge, { noDefaults: true, artifactsDir })).contexts()[0]!,
      engine: { ready: none, want: () => {}, problem: () => undefined, installed: () => 'app', close: async () => {} },
      onTab: (_caller, tab) => {
        tabs.set(tab.name, tab)
        void targetOf(tab.page).then((target) => targets.set(tab, target)).catch(() => {})
      },
      leaves: (tab, hooks) => {
        const target = targets.get(tab)!
        const state = { hooks, closed: false, gone: () => {} }
        left.set(tab.name, state)
        return viewOf(target, real.release(target), state)
      },
      bare: async (_context, { id, url }, hooks) => {
        const target = await real.stranger(url ?? 'about:blank')
        const state = { hooks, closed: false, gone: () => {} }
        left.set(id.split('/').at(-1)!, state)
        return viewOf(target, Promise.resolve(), state)
      },
      ...more,
    })
  }

  beforeAll(async () => {
    local = await site({
      '/': '<title>Start</title><h1>Start</h1><button onclick="this.textContent=\'Pressed\'">Press</button>',
      '/wall': (_req, res) => res.writeHead(403, { 'content-type': 'text/html', 'cf-mitigated': 'challenge' }).end('<title>Just a moment...</title>'),
    })
  })
  afterAll(() => local.close())
  // A browser a test: its end closes the bridge, as the app's own ends with it.
  beforeEach(async () => {
    real = await bridgedBrowser(engine!)
    dir = mkdtempSync(join(tmpdir(), 'even-keel-aside-'))
    now = 1_000_000
    tabs = new Map()
    targets = new Map()
    left = new Map()
    owned = []
    app = make({
      own: async (_id, from, name) => {
        owned.push(readFileSync(from, 'utf8'))
        return { name, path: join(dir, name), size: 3 }
      },
    })
  })
  afterEach(async () => {
    await app.close()
    await real.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })

  const open = async (name = 'main'): Promise<Tab> => {
    await app.open(ONE, name, `${local.origin}/`)
    const tab = tabs.get(name)!
    await vi.waitFor(() => expect(targets.has(tab)).toBe(true))
    return tab
  }

  it('goes without the debugger, and comes back as it stands at the next call, under its name', async () => {
    const tab = await open()
    await tab.page.evaluate('window.mine = 1')

    await app.handOver(ONE, 'main')
    await vi.waitFor(() => expect(tab.page.isClosed()).toBe(true))
    expect(app.asideOf(ONE)).toEqual([{ name: 'main', lasts: false }])
    expect(await app.has(ONE, 'main')).toBe(true)
    expect(await app.list(ONE)).toEqual([`main: ${local.origin}/ "Start" (left to the user; a call of it takes it back)`])

    const said = await app.look(ONE, 'main', {})
    expect(said).toContain('the tab is yours again')
    expect(said).toContain('"Start"')
    const back = tabs.get('main')!
    expect([back.id, await back.page.evaluate('window.mine')]).toEqual([tab.id, 1])
    expect(app.asideOf(ONE)).toEqual([])
  })

  it('takes a window that its page opened while left, and brings it back with the tab', async () => {
    await open()
    await app.handOver(ONE, 'main')
    const { hooks } = left.get('main')!
    expect(hooks.room()).toBe(true)
    const target = await real.stranger(`${local.origin}/`)
    const window = hooks.window(viewOf(target, Promise.resolve(), { closed: false, gone: () => {} }))
    expect([window.name, window.tabId]).toEqual(['popup-1', 'agent:p1/ABC-1/popup-1'])
    expect((await app.list(ONE)).map((line) => line.split(':')[0])).toEqual(['main', 'popup-1'])

    await app.look(ONE, 'main', {})
    expect(app.asideOf(ONE)).toEqual([])
    const popup = tabs.get('popup-1')!
    expect([popup.id, popup.openedBy]).toEqual([window.id, 'person'])
    expect((await app.act(ONE, 'popup-1', stepsOf([{ do: 'click', on: 'text=Press' }]))).text).toContain('Pressed')
  })

  it('is closed as it stands, without the debugger coming back', async () => {
    await open()
    await app.handOver(ONE, 'main')
    await app.closeTab(ONE, 'main')
    expect(left.get('main')!.closed).toBe(true)
    expect(await app.list(ONE)).toEqual([])
    await expect(app.look(ONE, 'main', {})).rejects.toThrow('there is no tab main')
  })

  it('is forgotten when the person or the site closes it', async () => {
    await open()
    await app.handOver(ONE, 'main')
    left.get('main')!.gone()
    expect(await app.list(ONE)).toEqual([])
  })

  it('counts among the tabs one may have, and keeps however long the person takes', async () => {
    await open()
    await app.handOver(ONE, 'main')
    for (let number = 1; number < TABS_EACH; number++) await app.open(ONE, `t${number}`, `${local.origin}/`)
    await expect(app.open(ONE, 'more', `${local.origin}/`)).rejects.toThrow('tabs are open at once')
    for (let number = 1; number < TABS_EACH; number++) await app.closeTab(ONE, `t${number}`)

    now += 60 * 60_000
    await app.sweep()
    now += 60 * 60_000
    await app.sweep()
    expect(app.asideOf(ONE)).toEqual([{ name: 'main', lasts: false }])
  })

  it('is not left while somebody watches it elsewhere, and is not watched once left', async () => {
    const tab = await open()
    tab.channels = 1
    await expect(app.handOver(ONE, 'main')).rejects.toThrow('watches this tab from a phone or a browser')
    tab.channels = 0

    await app.handOver(ONE, 'main')
    await expect(app.watch(ONE, 'main', {} as never)).rejects.toMatchObject({ notice: { code: 'browser.inApp' } })
    expect(app.asideOf(ONE)).toHaveLength(1)
  })

  /** As the `+` of the panel opens one. */
  const plus = () => app.openFor({ ...ONE, name: '' }, `${local.origin}/`, { lasts: true })
  const watched = () => app.watch(ONE, 'tab', { frame: async () => {}, page: () => {}, files: () => {}, place: () => {}, ended: () => {} })

  it('opens for the person without the debugger, which the first call of it brings (BTN-2862)', async () => {
    expect(await plus()).toBe('tab')
    expect(tabs.size).toBe(0)
    expect(app.asideOf(ONE)).toEqual([{ name: 'tab', lasts: true }])
    await vi.waitFor(async () => expect(await app.list(ONE)).toEqual([`tab: ${local.origin}/ "Start" (the user opened it; your first call of it connects you to it)`]))

    const said = await app.look(ONE, 'tab', {})
    expect(said).toContain('the user opened this tab')
    expect(said).toContain('"Start"')
    expect(tabs.get('tab')!.lasts).toBe(true)
    expect(app.asideOf(ONE)).toEqual([])
  })

  it('brings the debugger to such a tab, and to its window, once the person watches it from elsewhere', async () => {
    await plus()
    const target = await real.stranger(`${local.origin}/`)
    left.get('tab')!.hooks.window(viewOf(target, Promise.resolve(), { closed: false, gone: () => {} }))

    ;(await watched()).close()
    expect(app.asideOf(ONE)).toEqual([])
    expect([...tabs.keys()]).toEqual(['tab', 'popup-1'])
    // It is still news to the session.
    expect(await app.look(ONE, 'tab', {})).toContain('the user opened this tab')
  })

  it('is watched nowhere else once the session has left it to the person itself', async () => {
    await plus()
    await app.handOver(ONE, 'tab')
    await expect(watched()).rejects.toMatchObject({ notice: { code: 'browser.inApp' } })
    expect(app.asideOf(ONE)).toEqual([{ name: 'tab', lasts: true }])
  })

  it('tells the session that the person closed such a tab', async () => {
    await plus()
    left.get('tab')!.gone(true)
    await expect(app.look(ONE, 'tab', {})).rejects.toThrow('the person closed tab tab')
  })

  it('is what the agent is told to do with a captcha', async () => {
    const said = await app.open(ONE, 'main', `${local.origin}/wall`)
    expect(said).toContain('leave the person the tab with tab_leave and ask them to pass it')
  })

  it('is not named with a captcha by an app that cannot leave a tab', async () => {
    await app.close()
    app = make({ leaves: undefined })
    const said = await app.open(ONE, 'main', `${local.origin}/wall`)
    expect(said).toContain('ask the person to pass it in this tab')
    expect(said).not.toContain('tab_leave')
  })

  it("is for a tab of the desktop app only: a machine's browser says so", async () => {
    await app.close()
    app = make({ leaves: undefined })
    await open()
    await expect(app.handOver(ONE, 'main')).rejects.toThrow("only a tab in the user's desktop app")
    expect(await app.look(ONE, 'main', {})).toContain('"Start"')
  })

  it("gives the person's download in a left view to their own folder", async () => {
    await open()
    await app.handOver(ONE, 'main')
    let done: (completed: boolean) => void = () => {}
    let path = ''
    left.get('main')!.hooks.download({
      url: `${local.origin}/a.txt`,
      name: 'a.txt',
      save: (to) => (path = to),
      cancel: () => {},
      again: () => {},
      onProgress: () => {},
      onDone: (listener) => (done = listener),
    })
    writeFileSync(path, 'abc')
    done(true)
    await vi.waitFor(() => expect(owned).toEqual(['abc']))
    await vi.waitFor(() => expect(existsSync(path)).toBe(false))
  })
})
