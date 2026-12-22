import { describe, expect, it } from 'vitest'
import { columnAt, tipShift } from './chartGeometry.js'

describe('columnAt', () => {
  it('names the column under a point of the plot', () => {
    expect(columnAt(100, 100, 700, 7)).toBe(0)
    expect(columnAt(199, 100, 700, 7)).toBe(0)
    expect(columnAt(200, 100, 700, 7)).toBe(1)
    expect(columnAt(799, 100, 700, 7)).toBe(6)
  })

  it('holds the edge column when the finger leaves the plot sideways', () => {
    expect(columnAt(10, 100, 700, 7)).toBe(0)
    expect(columnAt(900, 100, 700, 7)).toBe(6)
  })

  it('stands at the first column of a plot with no width or no columns', () => {
    expect(columnAt(50, 0, 0, 7)).toBe(0)
    expect(columnAt(50, 0, 100, 0)).toBe(0)
  })
})

describe('tipShift', () => {
  it('leaves a tip inside the window alone', () => {
    expect(tipShift(20, 200, 390, 8)).toBe(0)
  })

  it('brings a tip back from either edge', () => {
    expect(tipShift(300, 420, 390, 8)).toBe(-38)
    expect(tipShift(-30, 100, 390, 8)).toBe(38)
  })

  it('keeps the start of a tip wider than the window', () => {
    expect(tipShift(100, 600, 390, 8)).toBe(-92)
    expect(tipShift(-200, 300, 390, 8)).toBe(208)
  })
})
