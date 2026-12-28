// TEMPORARY (BTN-2690): the first pages of a fresh browser on a Mac runner, with and without a warm-up. Removed before the merge.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type BrowserContext } from 'playwright-core'
import { boundsOf, site, testEngine } from '../../src/browser/engine.fixture.js'
import { Hidden } from '../../src/browser/hidden.js'
import { VIEWPORT } from '../../src/browser/launch.js'
import { Tab } from '../../src/browser/tab.js'
import { notice } from './notice.js'

const COLOURS = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0]] as const
const QUARTERS = `<body style="margin:0;display:grid;grid:50vh 50vh/50vw 50vw">${['#f00', '#0f0', '#00f', '#ff0'].map((color) => `<div style="background:${color}"></div>`).join('')}`
const local = await site({ '/': QUARTERS, '/tall': `${QUARTERS}<div style="height:2000px"></div>` })

async function fresh(warm: boolean): Promise<BrowserContext> {
  const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'probe-')), {
    executablePath: testEngine()!,
    headless: true,
    chromiumSandbox: false,
    args: ['--disable-audio-output'],
    ignoreDefaultArgs: ['--mute-audio'],
    viewport: VIEWPORT,
  })
  if (warm) {
    const first = await context.browser()!.newContext()
    await (await first.newPage()).screenshot().catch(() => {})
    await first.close()
  }
  return context
}

async function sizes(context: BrowserContext, picture: Buffer): Promise<string> {
  const boxes = await boundsOf(context.browser()!, picture, COLOURS)
  return boxes.map((each) => (each ? `${each.right - each.left}x${each.bottom - each.top}` : '-')).join(' ')
}

const told = (error: unknown) => `failed: ${(error as Error).message.split('\n')[0]!.slice(0, 120)}`

const CASES: Record<string, (context: BrowserContext) => Promise<string>> = {
  // As the service opens a session's first tab: a page of the profile's own context.
  tab: async (context) => {
    const tab = new Tab('main', await context.newPage(), new Hidden())
    await tab.open(`${local.origin}/tall`)
    const shot = async (full: boolean) => sizes(context, (await tab.shot({ full })).data).catch(told)
    return `full ${await shot(true)} | view ${await shot(false)} | full ${await shot(true)}`
  },
  // As `sheet.test.ts` takes its first picture.
  small: async (context) => {
    const small = await context.browser()!.newContext({ viewport: { width: 200, height: 160 } })
    const page = await small.newPage()
    await page.setContent(QUARTERS)
    return sizes(context, await page.screenshot({ type: 'jpeg', quality: 90 }))
  },
  // As `tab-shots.test.ts` does.
  other: async (context) => {
    const tab = new Tab('main', await (await context.browser()!.newContext()).newPage(), new Hidden())
    await tab.open(`${local.origin}/tall`)
    return sizes(context, (await tab.shot({ full: true })).data)
  },
}

const said: string[] = []
for (const [name, run] of Object.entries(CASES)) {
  for (const warm of [false, true]) {
    const lines: string[] = []
    for (const turn of [1, 2, 3]) {
      const context = await fresh(warm)
      try {
        lines.push(`${turn}) ${await run(context).catch(told)}`)
      } finally {
        await context.browser()!.close()
      }
    }
    said.push(`${name}${warm ? ', warm' : ''}: ${lines.join(' ;; ')}`)
  }
}

notice('first', said.join('\n'))
await local.close()
