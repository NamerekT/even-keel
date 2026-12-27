import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Browser, Page } from 'playwright-core'
import { launchEngine, site, testEngine, type Site } from './engine.fixture.js'
import { pick, placed, type PickAsk, type Placed, type RawPlace } from './pick-page.js'
import { anchorOf, type Box, type PlaceAnchor } from './place.js'

const engine = testEngine()

/** A row of symbols drawn anew as new elements at each `draw()`, as a wave of a page does every 90 ms (BTN-2611). */
const WAVE = `<style>body{margin:0}pre{position:absolute;margin:0;left:20px;top:20px;width:600px;height:60px;font:16px/20px monospace}i{font-style:normal}</style>
<pre></pre><p style="position:absolute;margin:0;left:20px;top:200px">Under the wave</p>
<script>let turn = 0
const draw = () => {
  turn++
  document.querySelector('pre').replaceChildren(...Array.from({ length: 40 }, (_, at) => Object.assign(document.createElement('i'), { textContent: (at + turn) % 3 ? '-' : '--' })))
}
draw()</script>`
const at = (top: number) => `style="position:absolute;margin:0;left:20px;top:${top}px;width:200px;height:20px"`
const LIST = `<style>body{margin:0}ul{position:absolute;margin:0;padding:0;list-style:none;left:20px;top:20px;width:200px}li{height:20px}</style>
<ul><li>-</li><li>-</li><li>--</li><li>-</li></ul>
<button id="add" ${at(200)}>Add to cart</button><p ${at(240)}>A line that stays</p>
<div id="log" ${at(300)}><span>12:00:00 started</span></div>`

describe.skipIf(engine === undefined)('a mark whose content is drawn anew', { timeout: 30_000 }, () => {
  let local: Site
  let browser: Browser
  let page: Page
  beforeAll(async () => {
    local = await site({ '/wave': WAVE, '/list': LIST })
    browser = await launchEngine(engine!)
  })
  afterAll(async () => {
    await browser.close()
    await local.close()
  })
  beforeEach(async () => {
    page = await browser.newPage()
  })
  afterEach(() => page.close())

  const open = (path: string) => page.goto(`${local.origin}${path}`)
  const run = (code: string) => page.evaluate(code)
  const picked = async (ask: Omit<PickAsk, 'id'>): Promise<{ box: Box; anchor: PlaceAnchor }> => {
    const raw = (await run(pick({ id: 'a', ...ask }, 40))) as RawPlace
    // As it comes back from the page that keeps it.
    return { box: raw.box, anchor: anchorOf(JSON.parse(JSON.stringify(raw.anchor)))! }
  }
  const boxOf = async (anchor: PlaceAnchor) => ((await run(placed(null, [{ id: 'a', anchor }]))) as Placed).spots[0]!.box

  it.each([
    ['an area', { x: 80, y: 20, area: { width: 200, height: 60 } }],
    ['an element', { x: 104, y: 30 }],
  ])('holds %s to the block around it through sixty redraws', async (_, ask) => {
    await open('/wave')
    const { box, anchor } = await picked(ask)
    const first = await boxOf(anchor)
    expect(first).not.toBeNull()
    expect(Math.abs(first!.x - box.x)).toBeLessThan(2)
    const seen: Array<Box | null> = []
    for (let poll = 0; poll < 60; poll++) {
      await run('draw()')
      seen.push(await boxOf(anchor))
    }
    expect(seen).toEqual(Array(60).fill(first))
  }, 30_000)

  it('moves with that block, and finds it again after a reload', async () => {
    await open('/wave')
    const { anchor } = await picked({ x: 80, y: 20, area: { width: 200, height: 60 } })
    await run('draw()')
    expect(await boxOf(anchor)).toMatchObject({ x: 80, y: 20 })
    await run(`document.querySelector('pre').style.left = '120px'; draw()`)
    expect(await boxOf(anchor)).toMatchObject({ x: 180, y: 20, width: 200, height: 60 })
    await page.reload()
    // A like symbol at the same order proves nothing: the block says where.
    await run('draw()')
    expect(await boxOf(anchor)).toMatchObject({ x: 80, y: 20, width: 200, height: 60 })
  })

  it.each([
    ['a button', { x: 100, y: 210 }, `document.querySelector('#add').remove()`],
    ['an area of it', { x: 20, y: 200, area: { width: 200, height: 20 } }, `document.querySelector('#add').remove()`],
    ['a short item of a list', { x: 30, y: 70 }, `document.querySelectorAll('li')[2].remove()`],
  ])('has no place for %s that was taken off the page', async (_, ask, remove) => {
    await open('/list')
    const { anchor } = await picked(ask)
    expect(await boxOf(anchor)).not.toBeNull()
    await run(remove)
    expect(await boxOf(anchor)).toBeNull()
  })

  it('holds a line that was drawn anew with other words', async () => {
    await open('/list')
    const { anchor } = await picked({ x: 30, y: 308 })
    const first = await boxOf(anchor)
    await run(`document.querySelector('#log').innerHTML = '<span>12:00:09 finished</span>'`)
    expect(await boxOf(anchor)).toEqual(first)
  })
})
