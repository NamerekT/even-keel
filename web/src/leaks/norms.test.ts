import { describe, expect, it } from 'vitest'
import { DEFAULT_LEAK_NORMS, LEAK_NORM_KEYS, type LeakNormKey } from '../../../src/stats/leaks.js'
import { normChanges, normOf, type NormLine } from './norms.js'

const shared = (): Record<LeakNormKey, NormLine> =>
  Object.fromEntries(LEAK_NORM_KEYS.map((key) => [key, { own: false, text: String(DEFAULT_LEAK_NORMS[key]) }])) as Record<LeakNormKey, NormLine>

describe('normOf', () => {
  it('takes tokens with a k and a decimal comma for times', () => {
    expect(normOf('startTokens', '40k')).toBe(40_000)
    expect(normOf('overEstimate', '2,5')).toBe(2.5)
    expect(normOf('loopRepeats', ' 4 ')).toBe(4)
  })

  it('refuses what is not a number', () => {
    expect(normOf('loopRepeats', '')).toBeUndefined()
    expect(normOf('rereadShare', '10%')).toBeUndefined()
    expect(normOf('overEstimate', '-2')).toBeUndefined()
  })
})

describe('normChanges', () => {
  it('sends nothing when every norm stays as it was', () => {
    expect(normChanges(shared(), {})).toEqual({})
    expect(normChanges({ ...shared(), loopRepeats: { own: true, text: '5' } }, { loopRepeats: 5 })).toEqual({})
  })

  it('sends a norm made own or changed, and null for one put back to the shared', () => {
    const lines = { ...shared(), startTokens: { own: true, text: '60 000' }, overEstimate: { own: true, text: '2,5' } }
    expect(normChanges(lines, { overEstimate: 3, loopRepeats: 4 })).toEqual({ startTokens: 60_000, overEstimate: 2.5, loopRepeats: null })
  })

  it('refuses a save while an own norm is out of its range or not whole', () => {
    expect(normChanges({ ...shared(), loopRepeats: { own: true, text: '1' } }, {})).toBeUndefined()
    expect(normChanges({ ...shared(), rereadShare: { own: true, text: '12.5' } }, {})).toBeUndefined()
    expect(normChanges({ ...shared(), smallTaskMinutes: { own: true, text: '' } }, {})).toBeUndefined()
  })
})
