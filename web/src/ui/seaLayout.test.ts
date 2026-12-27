import { describe, expect, it } from 'vitest'
import { seaColumns, seaLayout } from './seaLayout.js'

/** Seven rows of a story with its gaps, the longest one on a 480px column. */
const TALE = 7 * 24 + 6 * 6

describe('seaLayout', () => {
  it('grows the boat with the window, up to 24px', () => {
    expect(seaLayout({ width: 1140, height: 1324, tale: TALE, foot: 0 }).size).toBeCloseTo(1140 / 72)
    expect(seaLayout({ width: 2300, height: 1324, tale: TALE, foot: 0 }).size).toBe(24)
  })

  it('shrinks the boat in a low window, but not below 8px', () => {
    expect(seaLayout({ width: 1140, height: 600, tale: TALE, foot: 0 }).size).toBeCloseTo((600 - TALE - 40) / 27.5)
    expect(seaLayout({ width: 300, height: 300, tale: TALE, foot: 0 }).size).toBe(8)
  })

  it('keeps the water near two thirds of the way down', () => {
    const { line } = seaLayout({ width: 1140, height: 1000, tale: TALE, foot: 0 })
    expect(line / 1000).toBeCloseTo(0.64, 2)
  })

  it('keeps the longest story 24px under the top, the water going down for it where it has to', () => {
    for (const height of [700, 850, 1324]) expect(seaLayout({ width: 1140, height, tale: TALE, foot: 0 }).taleTop).toBeGreaterThanOrEqual(24)
  })

  it('leaves the buttons their place under the boat', () => {
    const layout = seaLayout({ width: 900, height: 600, tale: TALE, foot: 120 })
    expect(layout.firstTop + 120).toBeLessThanOrEqual(600 + 1)
  })

  it('draws the picture past the bottom of the window', () => {
    const { rows, top, size } = seaLayout({ width: 1140, height: 1324, tale: TALE, foot: 0 })
    expect(top + rows * size * 1.1).toBeGreaterThanOrEqual(1324)
  })
})

describe('seaColumns', () => {
  it('covers the width in an odd number, so the mast stands in the middle', () => {
    for (const width of [390, 1000, 1140]) {
      const columns = seaColumns(width, 7.3)
      expect(columns % 2).toBe(1)
      expect(columns * 7.3).toBeGreaterThanOrEqual(width)
    }
  })
})
