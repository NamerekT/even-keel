import { describe, expect, it } from 'vitest'
import { newAbove } from './useLogGrow.js'

describe('newAbove', () => {
  it('names the entries that came over the first one shown', () => {
    expect(newAbove(['5', '4'], ['7', '6', '5', '4'])).toEqual(['7', '6'])
  })

  it('takes the older entries read later for no news', () => {
    expect(newAbove(['5', '4'], ['5', '4', '3', '2'])).toEqual([])
  })

  it('says nothing for a first list, an emptied one and one with another start', () => {
    expect(newAbove([], ['2', '1'])).toEqual([])
    expect(newAbove(['2', '1'], [])).toEqual([])
    expect(newAbove(['9'], ['5', '4'])).toEqual([])
  })
})
