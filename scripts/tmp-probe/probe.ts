// TEMPORARY (BTN-2690): what keeps a Mac runner's view at the size of the page. Removed before the merge.
import type { Browser, CDPSession, Page } from 'playwright-core'
import { boundsOf, launchEngine, site, testEngine } from '../../src/browser/engine.fixture.js'
import { notice } from './notice.js'

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const COLOURS = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0]] as const
const QUARTERS = `<body style="margin:0;display:grid;grid:50vh 50vh/50vw 50vw">${['#f00', '#0f0', '#00f', '#ff0'].map((color) => `<div style="background:${color}"></div>`).join('')}`
const MAX = { format: 'jpeg', quality: 60, everyNthFrame: 1 } as const

const local = await site({ '/': '<body style="margin:0;height:3000px"><h1>still</h1>' })
const said: string[] = []

type Fix = (cdp: CDPSession, width: number, height: number) => Promise<unknown>
const see: Fix = (cdp, width, height) => cdp.send('Emulation.setVisibleSize', { width, height })
const bounds: Fix = async (cdp, width, height) => {
  const { windowId } = await cdp.send('Browser.getWindowForTarget')
  await cdp.send('Browser.setWindowBounds', { windowId, bounds: { width, height: height + 87 } })
}
const both: Fix = async (cdp, width, height) => {
  await bounds(cdp, width, height)
  await see(cdp, width, height)
}
const FIXES = { none: async () => {}, see, bounds, both } satisfies Record<string, Fix>

function frames(cdp: CDPSession) {
  const t0 = Date.now()
  const log: string[] = []
  cdp.on('Page.screencastFrame', ({ metadata, sessionId }) => {
    void cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {})
    log.push(`${Date.now() - t0}:${metadata.deviceWidth}x${metadata.deviceHeight}`)
  })
  return log
}

const start = (cdp: CDPSession, width: number, height: number) => cdp.send('Page.startScreencast', { ...MAX, maxWidth: width, maxHeight: height })

/** As the service resizes a watched page: the stream goes while the page gets the size, then begins anew. */
async function resize(page: Page, cdp: CDPSession, fix: Fix, width: number, height: number): Promise<void> {
  await page.setViewportSize({ width, height })
  await cdp.send('Page.stopScreencast')
  await fix(cdp, width, height)
  await start(cdp, width, height)
  await pause(1500)
}

const whole = async (browser: Browser, page: Page) => {
  const boxes = await boundsOf(browser, await page.screenshot({ type: 'jpeg', quality: 90 }), COLOURS)
  return boxes.map((each) => (each ? `${each.right - each.left}x${each.bottom - each.top}` : '-')).join(' ')
}

for (const [name, fix] of Object.entries(FIXES)) {
  const lines: string[] = []
  for (const turn of [1, 2, 3]) {
    const browser = await launchEngine(testEngine()!)
    try {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
      const page = await context.newPage()
      const cdp = await context.newCDPSession(page)
      const log = frames(cdp)
      await page.goto(`${local.origin}/`)
      await fix(cdp, 1280, 800)
      await start(cdp, 1280, 800)
      await pause(1500)
      log.push('| 900x700')
      await resize(page, cdp, fix, 900, 700)
      log.push('| 390x844')
      await resize(page, cdp, fix, 390, 844)
      log.push('| 1280x800')
      await resize(page, cdp, fix, 1280, 800)
      const small = await browser.newContext({ viewport: { width: 200, height: 160 } })
      const blank = await small.newPage()
      await blank.setContent(QUARTERS)
      if (name !== 'none') await fix(await small.newCDPSession(blank), 200, 160)
      lines.push(`${turn}) ${log.join(' ')} | blank shot ${await whole(browser, blank)}`)
    } catch (error) {
      lines.push(`${turn}) failed: ${(error as Error).message.slice(0, 160)}`)
    } finally {
      await browser.close()
    }
  }
  said.push(`${name}: ${lines.join(' ;; ')}`)
}

for (const [name, fix] of Object.entries(FIXES)) {
  const lines: string[] = []
  for (const turn of [1, 2, 3, 4]) {
    const browser = await launchEngine(testEngine()!)
    try {
      const context = await browser.newContext({ viewport: { width: 200, height: 160 } })
      const page = await context.newPage()
      await page.setContent(QUARTERS)
      await fix(await context.newCDPSession(page), 200, 160)
      lines.push(`${turn}) ${await whole(browser, page)}`)
    } catch (error) {
      lines.push(`${turn}) failed: ${(error as Error).message.slice(0, 160)}`)
    } finally {
      await browser.close()
    }
  }
  said.push(`first window, ${name}: ${lines.join(' ;; ')}`)
}

notice('views', said.join('\n'))
await local.close()
