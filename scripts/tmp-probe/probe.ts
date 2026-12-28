// TEMPORARY (BTN-2690): facts about the Mac runners, printed as annotations. Removed before the merge.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type BrowserContext, type CDPSession, type Page } from 'playwright-core'
import { boundsOf, testEngine } from '../../src/browser/engine.fixture.js'
import { settleOsPassword } from '../../src/browser/local-state.js'
import { notice } from './notice.js'

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const COLOURS = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0]] as const
const QUARTERS = `<body style="margin:0;display:grid;grid:50vh 50vh/50vw 50vw">${['#f00', '#0f0', '#00f', '#ff0'].map((color) => `<div style="background:${color}"></div>`).join('')}`

function jpegSize(data: Buffer): string {
  for (let at = 2; at < data.length - 8; ) {
    const marker = data[at + 1]!
    if (marker >= 0xc0 && marker <= 0xc3) return `${data.readUInt16BE(at + 7)}x${data.readUInt16BE(at + 5)}`
    at += 2 + data.readUInt16BE(at + 2)
  }
  return '?'
}

async function launch(args: string[] = []): Promise<BrowserContext> {
  const dir = mkdtempSync(join(tmpdir(), 'probe-'))
  settleOsPassword(dir)
  return chromium.launchPersistentContext(dir, { executablePath: testEngine()!, chromiumSandbox: false, args, viewport: { width: 1280, height: 800 } })
}

/** One picture of the screencast, and whether it holds the whole page. */
async function cast(context: BrowserContext, page: Page, cdp: CDPSession): Promise<string> {
  let said = 'no frame'
  let got: Buffer | undefined
  const take = ({ data, metadata, sessionId }: { data: string; metadata: { deviceWidth: number; deviceHeight: number }; sessionId: number }) => {
    void cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {})
    got = Buffer.from(data, 'base64')
    said = `dev=${metadata.deviceWidth}x${metadata.deviceHeight} jpeg=${jpegSize(got)}`
  }
  cdp.on('Page.screencastFrame', take)
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 80 })
  await pause(400)
  await cdp.send('Page.stopScreencast')
  cdp.off('Page.screencastFrame', take)
  const whole = async (picture: Buffer) => (await boundsOf(context.browser()!, picture, COLOURS).catch(() => [])).map((each) => (each ? `${each.right - each.left}x${each.bottom - each.top}` : '-')).join(' ')
  const shot = await page.screenshot({ type: 'jpeg', quality: 90 })
  return `cast ${said} [${got ? await whole(got) : ''}] shot ${jpegSize(shot)} [${await whole(shot)}]`
}

async function sizes(name: string, args: string[], fix?: (page: Page, cdp: CDPSession, width: number, height: number) => Promise<unknown>): Promise<void> {
  const context = await launch(args)
  const said: string[] = []
  try {
    for (const which of ['first tab', 'second tab']) {
      const page = which === 'first tab' ? (context.pages()[0] ?? (await context.newPage())) : await context.newPage()
      const cdp = await context.newCDPSession(page)
      await page.setContent(QUARTERS)
      const window = async () => `window ${JSON.stringify((await cdp.send('Browser.getWindowForTarget')).bounds)} outer/inner ${await page.evaluate(`outerWidth + 'x' + outerHeight + '/' + innerWidth + 'x' + innerHeight`)}`
      said.push(`${which}: ${await cast(context, page, cdp)} ${await window()}`)
      for (const [width, height] of [[700, 600], [390, 844], [200, 160], [900, 700]] as const) {
        await page.setViewportSize({ width, height })
        await fix?.(page, cdp, width, height)
        await pause(300)
        said.push(`${width}x${height}: ${await cast(context, page, cdp)} ${await window()}`)
      }
    }
  } catch (error) {
    said.push(`failed: ${(error as Error).message.slice(0, 300)}`)
  }
  notice(name, said.join('\n'))
  await context.close().catch(() => {})
}

await sizes('plain', [])
await sizes('visible', [], (_, cdp, width, height) => cdp.send('Emulation.setVisibleSize', { width, height }))
await sizes('bounds', [], async (_, cdp, width, height) => {
  const { windowId } = await cdp.send('Browser.getWindowForTarget')
  await cdp.send('Browser.setWindowBounds', { windowId, bounds: { width, height: height + 87 } })
})
await sizes('kiosk', ['--kiosk'])
await sizes('app', ['--app=about:blank'])
