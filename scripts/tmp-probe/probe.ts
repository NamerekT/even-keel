// TEMPORARY (BTN-2690): when a Mac runner's view takes a size, printed as annotations. Removed before the merge.
import type { Browser, CDPSession, Page } from 'playwright-core'
import { boundsOf, launchEngine, site, testEngine } from '../../src/browser/engine.fixture.js'
import { notice } from './notice.js'

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const COLOURS = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0]] as const
const QUARTERS = `<body style="margin:0;display:grid;grid:50vh 50vh/50vw 50vw">${['#f00', '#0f0', '#00f', '#ff0'].map((color) => `<div style="background:${color}"></div>`).join('')}`

const local = await site({ '/': '<body style="margin:0;height:3000px"><h1>still</h1>' })
const said: string[] = []

interface Cast {
  log: string[]
  start(): Promise<unknown>
  stop(): Promise<unknown>
}

function casting(page: Page, cdp: CDPSession, max?: { maxWidth: number; maxHeight: number }): Cast {
  const t0 = Date.now()
  const log: string[] = []
  cdp.on('Page.screencastFrame', ({ metadata, sessionId }) => {
    void cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {})
    log.push(`${Date.now() - t0}:${metadata.deviceWidth}x${metadata.deviceHeight}`)
  })
  return {
    log,
    start: () => (log.push(`${Date.now() - t0}:start`), cdp.send('Page.startScreencast', { format: 'jpeg', quality: 60, everyNthFrame: 1, ...max })),
    stop: () => cdp.send('Page.stopScreencast'),
  }
}

const inner = async (page: Page) => `inner ${await page.evaluate('innerWidth + "x" + innerHeight')}`

async function scenario(name: string, work: (page: Page, cdp: CDPSession, cast: Cast) => Promise<unknown>, max?: { maxWidth: number; maxHeight: number }): Promise<void> {
  let browser: Browser | undefined
  try {
    browser = await launchEngine(testEngine()!)
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    const page = await context.newPage()
    await page.goto(`${local.origin}/`)
    const cdp = await context.newCDPSession(page)
    const cast = casting(page, cdp, max)
    await work(page, cdp, cast)
    said.push(`${name}: ${cast.log.join(' ')}`)
  } catch (error) {
    said.push(`${name}: failed: ${(error as Error).message.slice(0, 200)}`)
  } finally {
    await browser?.close()
  }
}

const see = (cdp: CDPSession, width: number, height: number) => cdp.send('Emulation.setVisibleSize', { width, height })
const note = async (cast: Cast, page: Page, what: string) => void cast.log.push(`[${what} ${await inner(page)}]`)

await scenario('first stream of a new browser', async (page, cdp, cast) => {
  await note(cast, page, 'at once')
  await cast.start()
  await pause(1500)
  await note(cast, page, 'later')
})
await scenario('fix before the first stream', async (page, cdp, cast) => {
  await see(cdp, 1280, 800)
  await cast.start()
  await pause(2000)
  await note(cast, page, 'later')
})
await scenario('short, then fix, then stream', async (page, cdp, cast) => {
  await pause(1500)
  await see(cdp, 1280, 713)
  await see(cdp, 1280, 800)
  await cast.start()
  await pause(2000)
  await note(cast, page, 'later')
})
for (const [name, wait] of [['resize, fix at once', 0], ['resize, fix after 300 ms', 300]] as const) {
  await scenario(name, async (page, cdp, cast) => {
    await pause(1500)
    await cast.start()
    await pause(500)
    await cast.stop()
    await page.setViewportSize({ width: 900, height: 700 })
    await note(cast, page, 'resized')
    if (wait > 0) await pause(wait)
    await see(cdp, 900, 700)
    await cast.start()
    await pause(2000)
    await note(cast, page, 'later')
    await cast.stop()
    await cast.start()
    await pause(500)
    await see(cdp, 900, 700)
    await pause(1000)
  })
}
await scenario('resize under a running stream, fix at once', async (page, cdp, cast) => {
  await pause(1500)
  await cast.start()
  await pause(500)
  await page.setViewportSize({ width: 900, height: 700 })
  await see(cdp, 900, 700)
  await pause(2000)
  await note(cast, page, 'later')
})
await scenario('max size, resize, stop, fix, stream', async (page, cdp, cast) => {
  await pause(1500)
  await cast.start()
  await pause(500)
  await cast.stop()
  await page.setViewportSize({ width: 900, height: 700 })
  await see(cdp, 900, 700)
  await cast.start()
  await pause(2000)
  await note(cast, page, 'later')
}, { maxWidth: 900, maxHeight: 700 })

for (const [name, fixed] of [['new tab pictures', false], ['new tab pictures, fixed', true]] as const) {
  const browser = await launchEngine(testEngine()!)
  const seen: string[] = []
  for (const turn of [0, 1, 2, 3]) {
    const context = await browser.newContext({ viewport: { width: 200, height: 160 } })
    const page = await context.newPage()
    await page.setContent(QUARTERS)
    if (fixed) await see(await context.newCDPSession(page), 200, 160)
    const boxes = await boundsOf(browser, await page.screenshot({ type: 'jpeg', quality: 90 }), COLOURS)
    seen.push(`${turn}: ${boxes.map((each) => (each ? `${each.right - each.left}x${each.bottom - each.top}` : '-')).join(' ')} ${await inner(page)}`)
    await context.close()
  }
  await browser.close()
  said.push(`${name}: ${seen.join(' | ')}`)
}

notice('views', said.join('\n'))
await local.close()
