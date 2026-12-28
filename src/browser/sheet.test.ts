import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { boundsOf, launchEngine, testEngine } from './engine.fixture.js'
import { drawSheets, roomFor, SHEET_SIDE, sheetsOf, type Cell } from './sheet.js'

const cell = (width: number, height: number, caption = ['one']): Cell => ({ caption, picture: undefined, part: { x: 0, y: 0, width, height } })
const BOX = { width: 762, height: 720 }

describe('sheetsOf', () => {
  it('puts the cells in rows, in their order', () => {
    const [sheet, ...more] = sheetsOf([cell(1280, 800), cell(1280, 800), cell(1280, 800)], BOX)
    expect(more).toEqual([])
    expect(sheet!.cells.map(({ x, y, width }) => [x, y, width])).toEqual([[12, 12, 762], [786, 12, 762], [12, 525, 762]])
    expect(sheet!.width).toBe(SHEET_SIDE)
    expect(sheet!.height).toBeLessThan(SHEET_SIDE)
  })

  it('goes on to another sheet rather than draw smaller', () => {
    const sheets = sheetsOf(Array.from({ length: 12 }, () => cell(1280, 800)), BOX)
    expect(sheets.map((each) => each.cells.length)).toEqual([6, 6])
    for (const sheet of sheets) {
      expect(Math.max(sheet.width, sheet.height)).toBeLessThanOrEqual(SHEET_SIDE)
      expect(sheet.cells.every((each) => each.scale === sheets[0]!.cells[0]!.scale)).toBe(true)
    }
  })

  it('keeps the room of a caption over a narrow picture, and a small picture no bigger than twice', () => {
    const [sheet] = sheetsOf([cell(20, 700), cell(100, 50)], BOX)
    expect(sheet!.cells.map(({ width, scale }) => [width, scale > 1.9])).toEqual([[150, false], [200, true]])
    expect(sheet!.cells[1]!.scale).toBe(2)
  })

  it.each([[1280, 800], [390, 844], [2560, 200], [200, 2560], [30, 30]])('fills one sheet with as many as roomFor says: %i x %i', (width, height) => {
    const room = roomFor({ width, height }, 2, BOX)
    const cells = (count: number) => Array.from({ length: count }, () => cell(width, height, ['one', 'two']))
    expect(sheetsOf(cells(room), BOX)).toHaveLength(1)
    expect(sheetsOf(cells(room + 1), BOX)).toHaveLength(2)
  })
})

const engine = testEngine()

describe.skipIf(engine === undefined)('drawSheets', { timeout: 30_000 }, () => {
  let browser: Browser
  beforeAll(async () => void (browser = await launchEngine(engine!)))
  afterAll(() => browser?.close())

  /** 200×160 CSS pixels of four colours, taken on a screen of this scale. */
  async function quarters(deviceScaleFactor: number): Promise<Cell['picture']> {
    const size = { width: 200, height: 160 }
    const context = await browser.newContext({ viewport: size, deviceScaleFactor })
    try {
      const page = await context.newPage()
      const quarter = (color: string) => `<div style="background:${color}"></div>`
      await page.setContent(`<body style="margin:0;display:grid;grid:80px 80px/100px 100px">${['#f00', '#0f0', '#00f', '#ff0'].map(quarter).join('')}`)
      return { data: await page.screenshot({ type: 'jpeg', quality: 90 }), ...size }
    } finally {
      await context.close()
    }
  }

  const COLOURS = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0]] as const

  it.each([1, 1.25, 2])('shows the whole of a picture taken at scale %s, and of a part of it that part', async (scale) => {
    const picture = await quarters(scale)
    const drawn = async (part: Cell['part']) => (await drawSheets(browser, sheetsOf([{ caption: ['one'], picture, part }], BOX)))[0]!
    // A blurred edge of a JPEG takes a pixel or two of a colour off a side, a different count per system and scale.
    const near = (side: number, expected: number) => (Math.abs(side - expected) <= 4 ? expected : side)
    const sizes = async (sheet: Buffer) => (await boundsOf(browser, sheet, COLOURS)).map((each) => each && [near(each.right - each.left, 200), near(each.bottom - each.top, 160)])

    const whole = await drawn({ x: 0, y: 0, width: 200, height: 160 })
    expect(await sizes(whole)).toEqual([[200, 160], [200, 160], [200, 160], [200, 160]])
    const [red, green, blue, yellow] = await boundsOf(browser, whole, COLOURS)
    expect(green!.left).toBeGreaterThan(red!.left)
    expect(blue!.top).toBeGreaterThan(red!.top)
    // A blurred edge of a JPEG moves a border by a pixel.
    expect(Math.abs(yellow!.left - green!.left)).toBeLessThan(3)
    expect(Math.abs(yellow!.top - blue!.top)).toBeLessThan(3)

    expect(await sizes(await drawn({ x: 100, y: 80, width: 100, height: 80 }))).toEqual([undefined, undefined, undefined, [200, 160]])
  })

  it('draws a caption as text, and closes its context', async () => {
    const sheets = sheetsOf([cell(300, 200, ['<img src=x onerror=alert(1)> & "more"'])], BOX)
    const before = browser.contexts()
    const [picture] = await drawSheets(browser, sheets)
    expect(picture!.subarray(0, 2).toString('hex')).toBe('ffd8')
    expect(browser.contexts()).toEqual(before)
  })
})
