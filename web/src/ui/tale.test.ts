import { describe, expect, it } from 'vitest'
import { letterAt, rowNeeded, splitLine } from './tale.js'

describe('splitLine', () => {
  it('keeps the mark apart and breaks the rest between sentences, losing no character', () => {
    const text = '● Read it. Run the tests? All green.'
    const { mark, sentences } = splitLine(text)
    expect(mark).toBe('● ')
    expect(sentences).toEqual(['Read it.', 'Run the tests?', 'All green.'])
    expect(mark + sentences.join(' ')).toBe(text)
  })

  it('leaves a line with no mark and one sentence whole', () => {
    expect(splitLine(' a, b...')).toEqual({ mark: '', sentences: [' a, b...'] })
  })

  it('takes the quote that closes a sentence along with it', () => {
    expect(splitLine('He said "no." Then left.').sentences).toEqual(['He said "no."', 'Then left.'])
  })
})

describe('letterAt', () => {
  it('shows the letters typed, on open rows only, with the caret on the next one', () => {
    const bottoms = [24, 24, 48, 48]
    expect(bottoms.map((bottom, index) => letterAt(index, 2, bottom, 24))).toEqual(['shown', 'shown', 'hidden', 'hidden'])
    expect(bottoms.map((bottom, index) => letterAt(index, 2, bottom, 48))).toEqual(['shown', 'shown', 'caret', 'hidden'])
  })

  it('has no caret on a line not started or typed whole', () => {
    expect(letterAt(0, -1, 24, 24)).toBe('hidden')
    expect(letterAt(3, Infinity, 24, 24)).toBe('shown')
  })
})

describe('rowNeeded', () => {
  const lines = [
    [24, 24, 24],
    [54, 54, 78, 78],
  ]

  it('is the row of the last letter typed, or of the caret’s', () => {
    expect(rowNeeded(lines, [1, -1])).toBe(24)
    expect(rowNeeded(lines, [3, 2])).toBe(78)
    expect(rowNeeded(lines, [3, 0])).toBe(54)
  })

  it('is the whole line’s last row when it comes at once', () => {
    expect(rowNeeded(lines, [Infinity, Infinity])).toBe(78)
  })

  it('is null while nothing has started', () => {
    expect(rowNeeded(lines, [-1, -1])).toBeNull()
  })
})
