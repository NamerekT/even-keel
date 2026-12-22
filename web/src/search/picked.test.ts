import { describe, expect, it } from 'vitest'
import { FIRST, pickedIndex, stepped } from './picked.js'

const rows = (...ids: string[]) => ids.map((id) => ({ id }))

describe('pickedIndex', () => {
  it('stands on the first row until one is picked, rows that come later above it too', () => {
    expect(pickedIndex(rows('a', 'b'), FIRST, 'q')).toBe(0)
    expect(pickedIndex(rows('late', 'a', 'b'), FIRST, 'q')).toBe(0)
  })

  it('stays with the picked row when a late answer puts rows above it', () => {
    const pick = stepped(rows('a', 'b', 'c'), 0, 1, 'q')
    expect(pickedIndex(rows('a', 'b', 'c'), pick, 'q')).toBe(1)
    expect(pickedIndex(rows('late', 'later', 'a', 'b', 'c'), pick, 'q')).toBe(3)
  })

  it('keeps the place of a picked row that went away, inside the rows left', () => {
    const pick = stepped(rows('a', 'b', 'c'), 1, 1, 'q')
    expect(pickedIndex(rows('a', 'b', 'd', 'e'), pick, 'q')).toBe(2)
    expect(pickedIndex(rows('a'), pick, 'q')).toBe(0)
  })

  it('goes back to the first row on another query, tab or scope', () => {
    const pick = stepped(rows('a', 'b'), 0, 1, 'q')
    expect(pickedIndex(rows('a', 'b'), pick, 'qu')).toBe(0)
  })

  it('takes the first row when rows come after an arrow pressed over an empty list', () => {
    const pick = stepped([], 0, 1, 'q')
    expect(pickedIndex([], pick, 'q')).toBe(0)
    expect(pickedIndex(rows('a', 'b'), pick, 'q')).toBe(0)
  })
})

describe('stepped', () => {
  it('stops at both ends', () => {
    expect(stepped(rows('a', 'b'), 1, 1, 'q')).toEqual({ asked: 'q', id: 'b', at: 1 })
    expect(stepped(rows('a', 'b'), 0, -1, 'q')).toEqual({ asked: 'q', id: 'a', at: 0 })
  })
})
