import type { Browser } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { launchEngine, testEngine } from './engine.fixture.js'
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

  it('draws a caption as text, and closes its context', async () => {
    const sheets = sheetsOf([cell(300, 200, ['<img src=x onerror=alert(1)> & "more"'])], BOX)
    const before = browser.contexts()
    const [picture] = await drawSheets(browser, sheets)
    expect(picture!.subarray(0, 2).toString('hex')).toBe('ffd8')
    expect(browser.contexts()).toEqual(before)
  })
})
