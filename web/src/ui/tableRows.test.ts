import { describe, expect, it } from 'vitest'
import { matchesSearch, sortRows } from './tableRows.js'

describe('matchesSearch (BTN-2790)', () => {
  it.each([
    ['', true],
    ['   ', true],
    [',', true],
    ['cache', true],
    ['CACHE warm', true],
    ['warm cache', true],
    ['cache cold', false],
    ['cold, warm', true],
    ['cold, frozen', false],
    ['cache cold, abc-12', true],
  ])('«%s»', (query, expected) => {
    expect(matchesSearch('ABC-12 Warm the cache', query)).toBe(expected)
  })
})

interface Row {
  id: string
  figure: number | null
  name: string | null
}

const rows: Row[] = [
  { id: 'ABC-2', figure: 5, name: 'beta' },
  { id: 'ABC-1', figure: null, name: null },
  { id: 'ABC-10', figure: 7, name: 'Alpha' },
  { id: 'ABC-3', figure: 5, name: 'gamma' },
]

const ids = (value: (row: Row) => string | number | null, down: boolean) => sortRows(rows, value, down, (row) => row.id, 'en').map((row) => row.id)

describe('sortRows (BTN-2790)', () => {
  it('sorts figures both ways and keeps equal ones by their key', () => {
    expect(ids((row) => row.figure, true)).toEqual(['ABC-10', 'ABC-2', 'ABC-3', 'ABC-1'])
    expect(ids((row) => row.figure, false)).toEqual(['ABC-2', 'ABC-3', 'ABC-10', 'ABC-1'])
  })

  it('keeps a row without a value at the bottom in either direction', () => {
    expect(ids((row) => row.name, false)).toEqual(['ABC-10', 'ABC-2', 'ABC-3', 'ABC-1'])
    expect(ids((row) => row.name, true)).toEqual(['ABC-3', 'ABC-2', 'ABC-10', 'ABC-1'])
  })

  it('reads the numbers inside a text as numbers', () => {
    expect(ids((row) => row.id, false)).toEqual(['ABC-1', 'ABC-2', 'ABC-3', 'ABC-10'])
  })

  it('leaves the given list as it was', () => {
    ids((row) => row.figure, true)
    expect(rows[0]!.id).toBe('ABC-2')
  })
})
