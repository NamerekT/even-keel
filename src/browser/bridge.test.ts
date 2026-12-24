import { chromium, type Browser, type BrowserContext, type CDPSession } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { Addresses } from './addresses.js'
import { bridgedBrowser, type BridgedBrowser } from './bridge.fixture.js'
import { Consents } from './consents.js'
import { ALL_FREE, site, testEngine, type Site } from './engine.fixture.js'
import { Gate } from './gate.js'
import { Hidden } from './hidden.js'
import { drawSheets } from './sheet.js'
import { stepsOf } from './steps.js'
import { Tab } from './tab.js'

const engine = testEngine()

describe.skipIf(engine === undefined)('BrowserBridge', { timeout: 30_000 }, () => {
  let local: Site
  let other: Site
  let real: BridgedBrowser
  let browser: Browser
  let context: BrowserContext

  beforeAll(async () => {
    other = await site({ '/inside': '<button>Inside</button>', '/secret': '<h1>The page of the hub</h1>' })
    const framed = other.origin.replace('127.0.0.1', 'localhost')
    local = await site({
      '/': '<title>Start</title><h1>Start</h1><button onclick="this.textContent=\'Pressed\'">Press</button>',
      '/framed': `<title>Framed</title><iframe src="${framed}/inside"></iframe>`,
      '/opens': '<a href="/" target="_blank" rel="opener">Open</a>',
    })
    real = await bridgedBrowser(engine!)
    browser = await chromium.connectOverCDP(real.bridge, { noDefaults: true })
    context = browser.contexts()[0]!
  })
  afterAll(async () => {
    await browser?.close().catch(() => {})
    await real?.close()
    await local.close()
    await other.close()
  })

  it('gives the page it was given, and the steps of a session work in it', async () => {
    const page = await context.newPage()
    const tab = new Tab('main', page, new Hidden())
    expect(await tab.open(`${local.origin}/`)).toContain('Start')
    expect((await tab.act(stepsOf([{ do: 'click', on: 'text=Press' }]))).text).toContain('Pressed')
    expect((await tab.shot({})).data.length).toBeGreaterThan(500)
    await tab.close()
    expect(context.pages()).toEqual([])
  })

  it('reaches into a frame of another site', async () => {
    const page = await context.newPage()
    const tab = new Tab('main', page, new Hidden())
    expect(await tab.open(`${local.origin}/framed`)).toContain('Inside')
    await tab.close()
  })

  it('knows no page it was not given', async () => {
    const page = await context.newPage()
    await page.goto(`${local.origin}/`)
    const stranger = await real.stranger(`${other.origin}/secret`)
    await vi.waitFor(async () => expect((await real.targets()).map(({ url }) => url)).toContain(`${other.origin}/secret`))
    const [ofBrowser, ofPage] = [await browser.newBrowserCDPSession(), await context.newCDPSession(page)]
    const ask = (from: CDPSession, method: string, params: object) => from.send(method as 'Target.getTargetInfo', params as never)

    expect(context.pages()).toEqual([page])
    await expect(ask(ofBrowser, 'Target.getTargets', {})).rejects.toThrow('not for this browser')
    for (const method of ['Target.getTargetInfo', 'Target.attachToTarget', 'Target.closeTarget']) await expect(ask(ofBrowser, method, { targetId: stranger }), method).rejects.toThrow('No target')
    for (const method of ['Target.getTargetInfo', 'Target.attachToTarget', 'Target.closeTarget', 'Target.getTargets', 'Target.createTarget', 'Browser.close', 'Fetch.disable']) {
      await expect(ask(ofPage, method, { targetId: stranger, url: 'about:blank' }), method).rejects.toThrow('not for a page')
    }
    expect((await real.targets()).map(({ targetId }) => targetId)).toContain(stranger)
    await page.close()
  })

  it('draws the sheets of a movement on a page of its own', async () => {
    const [sheet] = await drawSheets(browser, [{ width: 200, height: 100, cells: [] }])
    expect(sheet!.length).toBeGreaterThan(300)
    expect(context.pages()).toEqual([])
  })

  it('holds what the pages open and send for the gate, their frames and windows too', async () => {
    const consents = new Consents({ changed: () => {}, log: () => {} })
    const addresses = new Addresses({ ports: () => [Number(new URL(other.origin).port)], urls: () => [] })
    const gate = await Gate.on(context, { ...ALL_FREE, addresses, consents, words: () => [], now: () => Date.now(), secret: async () => ({ kind: 'missing' }), scrub: (text) => text })
    const page = await context.newPage()
    const guard = gate.add(page, { project: 'p', task: 'ABC-1', chat: null, name: 'main' })
    const tab = new Tab('main', page, new Hidden(), undefined, guard)

    expect(await tab.open(`${local.origin}/framed`)).not.toContain('Inside')
    await expect(tab.open(`${other.origin}/secret`)).rejects.toThrow('closed to this browser')

    await tab.open(`${local.origin}/opens`)
    const popup = page.waitForEvent('popup')
    await tab.act(stepsOf([{ do: 'click', on: 'text=Open' }]))
    const opened = await popup
    await opened.waitForLoadState()
    expect(await opened.title()).toBe('Start')
    expect(await opened.evaluate('window.opener !== null')).toBe(true)
    await opened.close()
    await tab.close()
  })
})
