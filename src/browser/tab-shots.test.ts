import type { Browser, BrowserContext } from 'playwright-core'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { boundsOf, launchEngine, site, testEngine, type Bounds, type Site } from './engine.fixture.js'
import { Hidden } from './hidden.js'
import { Tab } from './tab.js'

const engine = testEngine()

const RED = [255, 0, 0] as const
const BLUE = [0, 0, 255] as const
const GREEN = [0, 255, 0] as const
const PURPLE = [255, 0, 255] as const
const YELLOW = [255, 255, 0] as const

const bar = (position: string, color: string, inside = '') => `<div style="position:${position};left:0;right:0;height:60px;background:${color}">${inside}</div>`
const gap = (height: number) => `<div style="height:${height}px"></div>`
/** A header of `position`, a green block taller than the view, and a bar fixed to the view's bottom: 3060 px in all. */
const page = (position: string) => `<title>Bars</title><body style="margin:0${position.startsWith('fixed') ? ';padding-top:60px' : ''}">
  ${bar(`${position};top:0`, '#f00')}${gap(1000)}<div id="letter" style="height:1000px;width:600px;background:#0f0"></div>${gap(1000)}
  ${bar('fixed;bottom:0', '#00f', '<button id="within" style="height:40px;width:100px;border:0;background:#ff0"></button>')}
  <div id="box" style="position:absolute;top:100px;left:700px;width:200px;height:200px;overflow:auto"><div style="position:sticky;top:0;height:40px;background:#f0f"></div>${gap(600)}</div>
  <script>box.scrollTop = 100</script>`

/** The box without the pixel or two a JPEG blurs its edges by. */
const about = (box: Bounds | undefined) => box && [box.top, box.bottom].map((edge) => Math.round(edge / 10) * 10)

describe.skipIf(engine === undefined)('a picture taller than the view', { timeout: 30_000 }, () => {
  let browser: Browser
  let context: BrowserContext
  let local: Site
  let tab: Tab

  beforeAll(async () => {
    local = await site({ '/sticky': page('sticky'), '/fixed': page('fixed') })
    browser = await launchEngine(engine!)
  })
  afterAll(async () => {
    await browser?.close()
    await local?.close()
  })
  beforeEach(async () => {
    context = await browser.newContext()
    tab = new Tab('main', await context.newPage(), new Hidden())
  })
  afterEach(() => context.close())

  const scrolled = async (path: string) => {
    await tab.open(`${local.origin}${path}`)
    await tab.page.evaluate('scrollTo(0, 1500)')
  }
  const state = () => tab.page.evaluate(`[scrollY, document.querySelectorAll('[data-even-keel-moved], [data-even-keel-held]').length, getComputedStyle(document.body.firstElementChild).position]`)

  it.each(['sticky', 'fixed'])('has a %s header and a bottom bar at the page’s own ends, not over its middle', async (position) => {
    await scrolled(`/${position}`)
    const { data } = await tab.shot({ full: true })
    const [header, bottom, block, inner] = await boundsOf(browser, data, [RED, BLUE, GREEN, PURPLE])
    expect(about(header)).toEqual([0, 60])
    expect(about(bottom)).toEqual([3000, 3060])
    expect(about(block)).toEqual([1060, 2060])
    // A bar stuck inside a box that scrolls by itself is as it is seen.
    expect(about(inner)).toEqual([100, 140])
    expect(await state()).toEqual([1500, 0, position])
  })

  it.each(['sticky', 'fixed'])('of one element is not covered by a %s header or a bottom bar', async (position) => {
    await scrolled(`/${position}`)
    const { data } = await tab.shot({ on: '#letter' })
    const [header, bottom, block] = await boundsOf(browser, data, [RED, BLUE, GREEN])
    expect([header, bottom]).toEqual([undefined, undefined])
    expect(about(block)).toEqual([0, 1000])
    expect((await state() as unknown[]).slice(1)).toEqual([0, position])
  })

  it('leaves the bar that holds the element where it is', async () => {
    await scrolled('/sticky')
    const { data } = await tab.shot({ on: '#within' })
    const [button] = await boundsOf(browser, data, [YELLOW])
    // Moved away, the bar would leave the middle of the page in the picture.
    expect(about(button)).toEqual([0, 40])
  })
})
