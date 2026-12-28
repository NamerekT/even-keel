// TEMPORARY (BTN-2690): facts about the Mac runners, printed as annotations. Removed before the merge.
import type { Page } from 'playwright-core'
import { launchEngine, testEngine } from '../../src/browser/engine.fixture.js'
import { CLOSE_LIST, openField } from '../../src/browser/person-page.js'
import { functionOf } from '../../src/browser/in-page.js'
import { notice } from './notice.js'

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function jpegSize(data: Buffer): string {
  for (let at = 2; at < data.length - 8; ) {
    const marker = data[at + 1]!
    if (marker >= 0xc0 && marker <= 0xc3) return `${data.readUInt16BE(at + 7)}x${data.readUInt16BE(at + 5)}`
    at += 2 + data.readUInt16BE(at + 2)
  }
  return '?'
}

const browser = await launchEngine(testEngine()!)

async function bars(): Promise<void> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const page = await context.newPage()
  await page.setContent('<style>html{scrollbar-gutter:stable}body{margin:0}</style><p id="line" style="margin:0">a</p>')
  const read = (label: string) => page.evaluate(`'${label}: line=' + line.getBoundingClientRect().width + ' client=' + document.documentElement.clientWidth + ' inner=' + innerWidth`)
  const said = [await read('stable')]
  await page.evaluate(`document.documentElement.style.scrollbarWidth = 'thin'`)
  said.push(await read('thin'))
  await page.evaluate(`document.documentElement.style.scrollbarWidth = ''; document.documentElement.style.scrollbarGutter = 'auto'`)
  said.push(await read('auto at once'))
  await pause(500)
  said.push(await read('auto later'))
  notice('bars', said.join('\n'))
  await context.close()
}

async function shots(): Promise<void> {
  const said: string[] = []
  for (const deviceScaleFactor of [1, 1.25, 2]) {
    const context = await browser.newContext({ viewport: { width: 200, height: 160 }, deviceScaleFactor })
    const page = await context.newPage()
    const quarter = (color: string) => `<div style="background:${color}"></div>`
    await page.setContent(`<body style="margin:0;display:grid;grid:80px 80px/100px 100px">${['#f00', '#0f0', '#00f', '#ff0'].map(quarter).join('')}`)
    const view = await page.evaluate(`innerWidth + 'x' + innerHeight + ' dpr=' + devicePixelRatio + ' outer=' + outerWidth + 'x' + outerHeight`)
    const first = await page.screenshot({ type: 'jpeg', quality: 90 })
    await pause(500)
    const later = await page.screenshot({ type: 'jpeg', quality: 90 })
    const png = await page.screenshot()
    said.push(`scale ${deviceScaleFactor}: view ${view}; jpeg ${jpegSize(first)} later ${jpegSize(later)} png ${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`)
    await context.close()
  }
  notice('shots', said.join('\n'))
}

async function screencast(): Promise<void> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const page = await context.newPage()
  await page.setContent('<body style="margin:0;background:#08f">still')
  const cdp = await context.newCDPSession(page)
  const said: string[] = []
  let since = Date.now()
  cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    void cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {})
    const dt = Math.round(metadata.timestamp! * 1000 - since)
    said.push(`  frame +${Date.now() - since}ms ts+${dt} dev=${metadata.deviceWidth}x${metadata.deviceHeight} jpeg=${jpegSize(Buffer.from(data, 'base64'))}`)
  })
  const start = async (width: number, height: number) => {
    since = Date.now()
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 60, everyNthFrame: 1, maxWidth: width, maxHeight: height })
  }
  said.push('first start')
  await start(1280, 800)
  await pause(1500)
  for (const [width, height] of [[700, 600], [900, 700], [1280, 800], [954, 828], [700, 1100]] as const) {
    said.push(`resize ${width}x${height}, stream goes on`)
    since = Date.now()
    await page.setViewportSize({ width, height })
    await pause(1000)
    said.push('  restart')
    await cdp.send('Page.stopScreencast')
    await start(width, height)
    await pause(1500)
  }
  notice('screencast', said.join('\n'))
  await context.close()
}

async function lists(): Promise<void> {
  const said: string[] = []
  const open = async (page: Page, label: string) => {
    const from = Date.now()
    await page.mouse.click(40, 30)
    said.push(`${label}: click took ${Date.now() - from}ms`)
    let last = ''
    let slowest = 0
    for (let turn = 0; turn < 80; turn++) {
      const asked = Date.now()
      const now = String(await page.evaluate(`colour.matches(':open') + ' focus=' + document.hasFocus() + ' active=' + document.activeElement.id + ' vis=' + document.visibilityState`))
      slowest = Math.max(slowest, Date.now() - asked)
      if (now !== last) said.push(`  +${Date.now() - from}ms open=${(last = now)}`)
      await pause(25)
    }
    said.push(`  slowest evaluate ${slowest}ms; box ${await page.evaluate('JSON.stringify(colour.getBoundingClientRect())')}`)
    const found = await page.evaluateHandle(openField(false))
    said.push(`  openField ${found.asElement() === null ? 'null' : 'element'}`)
  }
  const make = async () => {
    const page = await browser.newPage()
    await page.setContent('<select id="colour" style="margin:20px"><option>White<option>Black</select>')
    return page
  }
  const one = await make()
  await open(one, 'first page')
  await one.locator('#colour').evaluate(functionOf<boolean>(CLOSE_LIST))
  await open(one, 'after CLOSE_LIST')
  await one.close()
  await open(await make(), 'second page')
  notice('lists', said.join('\n'))
}

for (const probe of [bars, shots, screencast, lists]) await probe().catch((error: Error) => notice(probe.name, `failed: ${error.stack}`))
await browser.close()
