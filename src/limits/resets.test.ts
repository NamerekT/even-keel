import { describe, expect, it } from 'vitest'
import { currentResets, resetClearing, resetKind, resetList, resetsOfList, type LimitReset } from './resets.js'

const AT = '2030-01-01T10:00:00.000Z'
const full = (expiresAt: string | null): LimitReset => ({ clears: ['fiveHour', 'sevenDay'], expiresAt })
const fable: LimitReset = { clears: ['model'], expiresAt: '2030-01-05T00:00:00.000Z' }

describe('resetKind', () => {
  it.each([
    [['fiveHour', 'sevenDay', 'model'], 'full'],
    [['fiveHour', 'sevenDay'], 'full'],
    [['sevenDay'], 'week'],
    [['model'], 'fable'],
    [['fiveHour', 'model'], 'fable'],
    [['fiveHour'], 'fiveHour'],
    [[], 'other'],
  ] as const)('%j is %s', (clears, kind) => {
    expect(resetKind({ clears: [...clears] })).toBe(kind)
  })
})

describe('resetsOfList', () => {
  it('puts the soonest end first and the dateless last', () => {
    const resets = resetsOfList([full(null), full('2030-01-09T00:00:00.000Z'), fable], AT)
    expect(resets.available).toBe(3)
    expect(resets.list?.map((reset) => reset.expiresAt)).toEqual(['2030-01-05T00:00:00.000Z', '2030-01-09T00:00:00.000Z', null])
  })
})

describe('currentResets', () => {
  const resets = resetsOfList([full('2030-01-01T10:30:00.000Z'), full(null)], AT)

  it('drops a reset past its end between the polls', () => {
    expect(currentResets(resets, new Date('2030-01-01T10:29:00.000Z'))).toBe(resets)
    expect(currentResets(resets, new Date('2030-01-01T10:30:00.000Z'))).toEqual({ ...resets, available: 1, list: [full(null)] })
  })

  it('knows nothing from a reading over two hours old', () => {
    expect(currentResets(resets, new Date('2030-01-01T12:00:00.000Z'))?.available).toBe(1)
    expect(currentResets(resets, new Date('2030-01-01T12:00:01.000Z'))).toBeUndefined()
    expect(currentResets({ ...resets, updatedAt: 'nope' }, new Date(AT))).toBeUndefined()
  })
})

describe('resetList', () => {
  it('takes a bare count as full resets with no date', () => {
    expect(resetList({ available: 2, applicable: null, updatedAt: AT })).toEqual([full(null), full(null)])
    expect(resetList(undefined)).toEqual([])
  })
})

describe('resetClearing', () => {
  const resets = resetsOfList([fable, full('2030-01-09T00:00:00.000Z')], AT)

  it('finds the first reset that empties every spent window', () => {
    expect(resetClearing(resets, ['model'])).toEqual(fable)
    expect(resetClearing(resets, ['sevenDay'])?.expiresAt).toBe('2030-01-09T00:00:00.000Z')
    expect(resetClearing(resets, ['fiveHour', 'sevenDay'])?.expiresAt).toBe('2030-01-09T00:00:00.000Z')
  })

  it('finds none when a spent window stays spent', () => {
    expect(resetClearing(resetsOfList([fable], AT), ['sevenDay'])).toBeUndefined()
    expect(resetClearing(resets, [])).toBeUndefined()
  })
})
