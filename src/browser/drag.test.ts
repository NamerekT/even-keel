import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser, BrowserContext, Page } from 'playwright-core'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { FileDrag } from './drag.js'
import { launchEngine, site, testEngine, type Site } from './engine.fixture.js'

const engine = testEngine()

const ZONES = `<div id="zone" style="position:absolute;left:0;top:0;width:200px;height:200px">zone</div>
<input type="file" id="field" multiple style="position:absolute;left:0;top:250px;width:300px;height:60px">
<div id="halt" style="position:absolute;left:400px;top:0;width:100px;height:100px">halt</div>
<script>
const log = []
zone.ondragenter = zone.ondragover = (e) => {
  e.preventDefault()
  zone.dataset.over = [...e.dataTransfer.items].map((item) => item.type).join()
}
zone.ondragleave = () => delete zone.dataset.over
zone.ondrop = async (e) => {
  e.preventDefault()
  delete zone.dataset.over
  const files = await Promise.all([...e.dataTransfer.files].map(async (file) => file.name + ':' + await file.text()))
  log.push([e.clientX, e.clientY, ...files].join(' '))
}
halt.ondragover = (e) => e.stopPropagation()
</script>`

describe.skipIf(engine === undefined)('a file held over a page', { timeout: 60_000 }, () => {
  let own: Site
  let other: Site
  let browser: Browser
  let context: BrowserContext
  let page: Page
  let drag: FileDrag
  let dir: string
  let files: string[]

  const over = (x: number, y: number) => drag.over({ x, y, types: ['image/png', 'application/pdf'] })
  const log = (frame: Page | ReturnType<Page['frames']>[number] = page) => frame.evaluate('log') as Promise<string[]>
  const held = () => page.evaluate('zone.dataset.over ?? null')
  /** A page that opens a dropped file does it a moment later, in a tab of its own. */
  const settled = () => new Promise((resolve) => setTimeout(resolve, 500))

  beforeAll(async () => {
    other = await site({ '/': ZONES })
    own = await site({ '/': ZONES, '/outer': `<iframe src="${other.origin.replace('127.0.0.1', 'localhost')}/" style="position:absolute;left:10px;top:10px;width:600px;height:400px;border:0"></iframe>` })
    browser = await launchEngine(engine!)
  })
  afterAll(async () => {
    await browser.close()
    await Promise.all([own.close(), other.close()])
  })
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'even-keel-drag-'))
    files = [join(dir, 'a.txt'), join(dir, 'b.txt')]
    writeFileSync(files[0]!, 'one')
    writeFileSync(files[1]!, 'two')
    context = await browser.newContext()
    page = await context.newPage()
    drag = new FileDrag(page, await context.newCDPSession(page))
    await page.goto(own.origin)
  })
  afterEach(async () => {
    await context.close()
    rmSync(dir, { recursive: true, force: true })
  })

  it('is felt by the page, with the kinds of the files, until it leaves', async () => {
    await over(50, 50)
    expect(await held()).toBe('image/png,application/pdf')
    await drag.leave()
    await vi.waitFor(async () => expect(await held()).toBeNull())
  })

  it('gives the files to the place they were dropped at', async () => {
    await over(50, 50)
    await drag.drop({ x: 60, y: 70 }, files)
    await vi.waitFor(async () => expect(await log()).toEqual(['60 70 a.txt:one b.txt:two']))
  })

  it('gives the files to a file field', async () => {
    await drag.drop({ x: 30, y: 270 }, files)
    expect(await page.evaluate('[...field.files].map((file) => file.name)')).toEqual(['a.txt', 'b.txt'])
  })

  it.each([
    ['where nothing takes them', 350, 350],
    ['where the page keeps the drag to itself and takes nothing', 450, 50],
  ])('opens no file %s', async (_, x, y) => {
    await over(x, y)
    await drag.drop({ x, y }, files)
    await settled()
    await vi.waitFor(() => expect(context.pages().map((each) => each.url())).toEqual([`${own.origin}/`]))
  })

  /** A page with the zones of another site in a frame at 10, 10. */
  const framed = async () => {
    await page.goto(`${own.origin}/outer`)
    await vi.waitFor(() => expect(page.frames()).toHaveLength(2))
    const inner = page.frames()[1]!
    await inner.waitForLoadState()
    return inner
  }
  /** Held over the frame until it feels it, as a person's drag is: a frame that has loaded but is not drawn yet takes no drag. */
  const felt = (inner: Awaited<ReturnType<typeof framed>>) =>
    vi.waitFor(async () => {
      await over(60, 60)
      expect(await inner.evaluate('zone.dataset.over ?? null')).toBe('image/png,application/pdf')
    })

  it('is felt by a frame of another site that the drag comes into from the page', async () => {
    const inner = await framed()
    await over(5, 5)
    await felt(inner)
  })

  it('reaches a frame of another site, and opens no file there', async () => {
    const inner = await framed()
    await felt(inner)
    await drag.drop({ x: 60, y: 60 }, files)
    await vi.waitFor(async () => expect(await log(inner)).toEqual(['50 50 a.txt:one b.txt:two']))
    await drag.drop({ x: 360, y: 360 }, files)
    await settled()
    expect(context.pages()).toHaveLength(1)
  })
})
