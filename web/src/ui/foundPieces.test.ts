import { describe, expect, it } from 'vitest'
import { foundPieces, searchWords } from './foundPieces.js'

/** The text with its found pieces in brackets. */
const shown = (text: string, query: string) => foundPieces(text, searchWords(query)).map((piece) => (piece.hit ? `[${piece.text}]` : piece.text)).join('')

describe('searchWords', () => {
  it('splits a query by its spaces, case aside; a blank one has none', () => {
    expect(searchWords('  Logo  KEEL ')).toEqual(['logo', 'keel'])
    expect(searchWords('   ')).toEqual([])
  })
})

describe('foundPieces', () => {
  it('leaves a text whole without words or without a match', () => {
    expect(foundPieces('Export', [])).toEqual([{ text: 'Export', hit: false }])
    expect(foundPieces('Export', ['57'])).toEqual([{ text: 'Export', hit: false }])
  })

  it('marks every place of every word and keeps the case of the text', () => {
    expect(shown('Logo: a smaller logo, a keel', 'KEEL logo')).toBe('[Logo]: a smaller [logo], a [keel]')
  })

  it('marks words that overlap or touch as one piece', () => {
    expect(shown('backlog', 'backl klog')).toBe('[backlog]')
    expect(shown('ABC-157', 'abc- 157')).toBe('[ABC-157]')
  })

  it('takes the characters of an expression as they are', () => {
    expect(shown('v0.4 and v014', 'v0.4')).toBe('[v0.4] and v014')
  })

  it('keeps its place after a letter that grows in lower case', () => {
    expect(shown('İİ keel', 'keel')).toBe('İİ [keel]')
  })
})
