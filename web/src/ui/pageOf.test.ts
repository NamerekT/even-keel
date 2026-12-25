import { describe, expect, it } from 'vitest'
import { pageOf } from './pageOf.js'

const rows = (count: number) => Array.from({ length: count }, (_, index) => index + 1)

describe('pageOf (BTN-2510)', () => {
  it.each([
    [0, 0, { page: 0, pages: 1, from: 0, to: 0 }],
    [10, 0, { page: 0, pages: 1, from: 1, to: 10 }],
    [11, 1, { page: 1, pages: 2, from: 11, to: 11 }],
    [43, 0, { page: 0, pages: 5, from: 1, to: 10 }],
    [43, 4, { page: 4, pages: 5, from: 41, to: 43 }],
  ])('%i rows, page %i', (count, asked, expected) => {
    const { items, ...place } = pageOf(rows(count), asked, 10)
    expect(place).toEqual(expected)
    expect(items).toEqual(rows(count).slice(asked * 10, asked * 10 + 10))
  })

  it('goes back to the last page there is', () => {
    expect(pageOf(rows(12), 4, 10)).toMatchObject({ page: 1, items: [11, 12] })
    expect(pageOf(rows(12), -1, 10).page).toBe(0)
  })
})
