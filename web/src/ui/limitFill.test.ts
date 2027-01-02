import { describe, expect, it } from 'vitest'
import { limitFill } from './limitFill.js'

describe('limitFill (BTN-2791)', () => {
  it('fills a part of one cell below a whole window', () => {
    expect(limitFill(38)).toEqual([38])
    expect(limitFill(100)).toEqual([100])
  })

  it('adds a cell for every started window', () => {
    expect(limitFill(233)).toEqual([100, 100, 33])
    expect(limitFill(101)).toEqual([100, 1])
  })

  it('draws three cells at most, and leaves the rest to the figure', () => {
    expect(limitFill(640)).toEqual([100, 100, 100])
  })

  it('draws an empty cell for nothing taken', () => {
    expect(limitFill(0)).toEqual([0])
  })
})
