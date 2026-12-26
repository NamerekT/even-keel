import { describe, expect, it } from 'vitest'
import { RAIL_FOLDED, RAIL_OPEN, roomMarks } from './railRoom.js'

const marks = (window: number, rail: number) => roomMarks(rail, (px) => window <= px)

describe('roomMarks', () => {
  it('names the thresholds the page is at or under, the rail taken off the window', () => {
    expect(marks(1600, RAIL_OPEN)).toEqual({ under: [], wide: true })
    expect(marks(1386, RAIL_OPEN).under).toEqual([1200, 1140])
    expect(marks(1387, RAIL_OPEN).under).toEqual([1200])
    expect(marks(900, RAIL_FOLDED).under).toEqual([1200, 1140, 1000, 900])
  })

  it('is the window itself without a rail', () => {
    expect(marks(1140, 0).under).toEqual([1200, 1140])
    expect(marks(390, 0).under).toEqual([1200, 1140, 1000, 900, 640])
  })

  it('keeps the side column at 1442 with the rail open and at 1200 with it folded', () => {
    expect(marks(1442, RAIL_OPEN).wide).toBe(true)
    expect(marks(1200, RAIL_FOLDED).wide).toBe(true)
    expect(marks(1200, RAIL_OPEN).wide).toBe(false)
  })
})
