import { describe, expect, it } from 'vitest'
import { aimList, aimRows, shifts } from './railAim.js'

/** Four places of 40 px with a gap of 10. */
const SIZES = [0, 50, 100, 150].map((top) => ({ top, height: 40 }))

describe('aimList', () => {
  it('takes the middle half of a neighbour for going into it, its edges for moving past it', () => {
    expect(aimList(70, SIZES, 0, true)).toEqual({ into: 1, to: 0 })
    expect(aimList(52, SIZES, 0, true)).toEqual({ into: null, to: 0 })
    expect(aimList(88, SIZES, 0, true)).toEqual({ into: null, to: 1 })
    expect(aimList(52, SIZES, 3, true)).toEqual({ into: null, to: 1 })
  })

  it('never goes into its own place, nor anywhere with a folder', () => {
    expect(aimList(20, SIZES, 0, true)).toEqual({ into: null, to: 0 })
    expect(aimList(70, SIZES, 0, false).into).toBeNull()
  })

  it('finds a place between for what comes from outside the list', () => {
    expect(aimList(-20, SIZES, null, true)).toEqual({ into: null, to: 0 })
    expect(aimList(88, SIZES, null, true)).toEqual({ into: null, to: 2 })
    expect(aimList(400, SIZES, null, true)).toEqual({ into: null, to: 4 })
  })
})

describe('aimRows', () => {
  it('changes places once an edge of the carried row passes a neighbour’s middle', () => {
    expect(aimRows(0, SIZES, 0)).toBe(0)
    expect(aimRows(31, SIZES, 0)).toBe(1)
    expect(aimRows(135, SIZES, 0)).toBe(3)
    expect(aimRows(19, SIZES, 2)).toBe(0)
  })
})

describe('shifts', () => {
  it('moves the places between the old one and the new aside', () => {
    expect(shifts(SIZES, 0, 2, 0)).toEqual([0, -50, -50, 0])
    expect(shifts(SIZES, 3, 1, 0)).toEqual([0, 50, 50, 0])
  })

  it('opens a gap of what is carried for one from outside', () => {
    expect(shifts(SIZES, null, 2, 52)).toEqual([0, 0, 62, 62])
    expect(shifts(SIZES, null, null, 52)).toEqual([0, 0, 0, 0])
  })
})
