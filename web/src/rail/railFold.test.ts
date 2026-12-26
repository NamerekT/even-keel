import { describe, expect, it } from 'vitest'
import { foldedIn, liftedNext, withFold } from './railFold.js'

describe('foldedIn', () => {
  it('folds by itself only in a close window', () => {
    expect(foldedIn(null, true)).toBe(true)
    expect(foldedIn(null, false)).toBe(false)
  })

  it('keeps the choice of each kind of window apart', () => {
    const saved = withFold(null, true, false)
    expect(foldedIn(saved, true)).toBe(false)
    expect(foldedIn(saved, false)).toBe(false)
    const both = withFold(saved, false, true)
    expect(foldedIn(both, true)).toBe(false)
    expect(foldedIn(both, false)).toBe(true)
  })

  it('reads a broken choice as none', () => {
    for (const saved of ['{', 'null', '5', '{"close":"yes"}']) expect(foldedIn(saved, true)).toBe(true)
  })
})

describe('liftedNext', () => {
  it('lifts the open project out of a shut fold and lets it go with its page', () => {
    expect(liftedNext([], { over: false, open: 'A', hidden: true })).toEqual(['A'])
    expect(liftedNext(['A'], { over: false, open: 'B', hidden: false })).toEqual([])
  })

  it('leaves a project opened inside an open fold there', () => {
    expect(liftedNext([], { over: false, open: 'A', hidden: false })).toEqual([])
  })

  it('takes nothing from under the pointer', () => {
    expect(liftedNext(['A'], { over: true, open: 'B', hidden: true })).toEqual(['A', 'B'])
  })

  it('keeps the open one when its fold opens', () => {
    expect(liftedNext(['A'], { over: false, open: 'A', hidden: false })).toEqual(['A'])
  })
})
