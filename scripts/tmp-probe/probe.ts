// TEMPORARY (BTN-2690): facts about the Mac runners, printed as annotations. Removed before the merge.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type BrowserContext, type CDPSession, type Page } from 'playwright-core'
import { boundsOf, site, testEngine } from '../../src/browser/engine.fixture.js'
import { settleOsPassword } from '../../src/browser/local-state.js'
import { notice } from './notice.js'

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const COLOURS = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0]] as const
const QUARTERS = `<body style="margin:0;display:grid;grid:50vh 50vh/50vw 50vw">${['#f00', '#0f0', '#00f', '#ff0'].map((color) => `<div style="background:${color}"></div>`).join('')}<script>window.hit=[];addEventListener('mousedown',(e)=>hit.push(e.clientY))</script>`

async function launch(): Promise<BrowserContext> {
  const dir = mkdtempSync(join(tmpdir(), 'probe-'))
  settleOsPassword(dir)
  return chromium.launchPersistentContext(dir, { executablePath: testEngine()!, chromiumSandbox: false, viewport: { width: 1280, height: 800 } })
}

const whole = async (context: BrowserContext, picture: Buffer) => (await boundsOf(context.browser()!, picture, COLOURS).catch(() => [])).map((each) => (each ? `${each.right - each.left}x${each.bottom - each.top}` : '-')).join(' ')

async function cast(cdp: CDPSession): Promise<string> {
  let said = 'no frame'
  const take = ({ metadata, sessionId }: { metadata: { deviceWidth: number; deviceHeight: number }; sessionId: number }) => {
    void cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {})
    said = `${metadata.deviceWidth}x${metadata.deviceHeight}`
  }
  cdp.on('Page.screencastFrame', take)
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 60 })
  await pause(500)
  await cdp.send('Page.stopScreencast')
  cdp.off('Page.screencastFrame', take)
  return said
}

const context = await launch()
const other = await site({ '/': QUARTERS })
const local = await site({ '/': QUARTERS, '/frame': `<body style="margin:0"><iframe src="${other.origin.replace('127.0.0.1', 'localhost')}/" style="position:absolute;left:0;top:700px;width:600px;height:100px;border:0"></iframe>` })
const far = `${other.origin.replace('127.0.0.1', 'localhost')}/`
const said: string[] = []
const step = async (name: string, work: () => Promise<string>) => {
  said.push(`${name}: ${await work().catch((error: Error) => `failed: ${error.message.slice(0, 200)}`)}`)
}

/** A fresh second tab, as the service makes one. */
const tab = async (): Promise<[Page, CDPSession]> => {
  const page = await context.newPage()
  await page.goto(`${local.origin}/`)
  return [page, await context.newCDPSession(page)]
}

await (await context.newPage()).goto(`${local.origin}/`)

for (const turn of [1, 2, 3]) {
  await step(`fresh tab ${turn}, screenshot at once`, async () => {
    const [page] = await tab()
    const first = await whole(context, await page.screenshot({ type: 'jpeg' }))
    await pause(500)
    const later = await whole(context, await page.screenshot({ type: 'jpeg' }))
    await page.close()
    return `${first} | later ${later}`
  })
}

await step('fresh tab, press at the bottom', async () => {
  const [page] = await tab()
  await pause(500)
  await page.mouse.click(100, 780)
  const own = await page.evaluate('JSON.stringify(hit)')
  await page.goto(`${local.origin}/frame`)
  await pause(500)
  await page.mouse.click(100, 780)
  await pause(300)
  const framed = await page.frames()[1]!.evaluate('JSON.stringify(hit)')
  await page.close()
  return `page ${own} frame ${framed}`
})

for (const [name, fix] of [
  ['visible', (cdp: CDPSession, width: number, height: number) => cdp.send('Emulation.setVisibleSize', { width, height })],
  ['bounds', async (cdp: CDPSession, width: number, height: number) => {
    const { windowId } = await cdp.send('Browser.getWindowForTarget')
    await cdp.send('Browser.setWindowBounds', { windowId, bounds: { width, height: height + 87 } })
  }],
] as const) {
  await step(name, async () => {
    const [page, cdp] = await tab()
    await pause(500)
    const lines = [`plain ${await cast(cdp)}`]
    await fix(cdp, 1280, 800)
    lines.push(`fixed ${await cast(cdp)}`)
    await page.goto(`${local.origin}/?again`)
    lines.push(`same site ${await cast(cdp)}`)
    await page.goto(far)
    lines.push(`another site ${await cast(cdp)}`)
    await page.goto(`${local.origin}/`)
    lines.push(`back ${await cast(cdp)}`)
    await page.reload()
    lines.push(`reload ${await cast(cdp)}`)
    await page.screenshot({ fullPage: true })
    lines.push(`after full page shot ${await cast(cdp)}`)
    await page.locator('div').first().screenshot()
    lines.push(`after element shot ${await cast(cdp)}`)
    const behind = await context.newPage()
    lines.push(`after another tab ${await cast(cdp)}`)
    await behind.close()
    await page.setViewportSize({ width: 390, height: 844 })
    await fix(cdp, 390, 844)
    lines.push(`390x844 ${await cast(cdp)}`)
    await page.goto(far)
    lines.push(`390 another site ${await cast(cdp)}`)
    const [popup] = await Promise.all([context.waitForEvent('page'), page.evaluate(`void window.open('${local.origin}/')`)])
    await popup.waitForLoadState()
    lines.push(`popup ${await cast(await context.newCDPSession(popup))}`)
    await popup.close()
    await page.close()
    return lines.join('; ')
  })
}

notice('views', said.join('\n'))
await context.close()
await Promise.all([local.close(), other.close()])
