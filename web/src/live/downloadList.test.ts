import { describe, expect, it } from 'vitest'
import { pageEnd, pageStart } from './downloadList.js'

const room = { room: 200, day: 30, row: 40 }
const days = ['a', 'a', 'a', 'a', 'a', 'b', 'c', 'c', 'c', 'c', 'c', 'c']

describe('a page of the downloads window', () => {
  it('takes the files that fit whole, the lines of their days counted', () => {
    expect(pageEnd(days, 0, room)).toBe(4)
    // a, the line of b and the file of it, then the line of c: the third file does not fit.
    expect(pageEnd(days, 4, room)).toBe(6)
  })

  it('takes one file in a window lower than that', () => {
    expect(pageEnd(days, 3, { ...room, room: 10 })).toBe(4)
    expect(pageStart(days, 3, { ...room, room: 10 })).toBe(2)
  })

  it('leaves no file out and shows none twice going on', () => {
    const shown: number[] = []
    for (let from = 0; from < days.length; from = pageEnd(days, from, room)) {
      for (let each = from; each < pageEnd(days, from, room); each++) shown.push(each)
    }
    expect(shown).toEqual(days.map((_, index) => index))
  })

  it('fits backwards what fits forwards', () => {
    for (let end = 1; end <= days.length; end++) {
      const start = pageStart(days, end, room)
      expect(pageEnd(days, start, room)).toBeGreaterThanOrEqual(end)
      if (start > 0) expect(pageEnd(days, start - 1, room)).toBeLessThan(end)
    }
  })
})
