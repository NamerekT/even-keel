import { describe, expect, it } from 'vitest'
import type { RateLimits } from './model.js'
import { currentResets, isUntouched, resetClearing, resetGives, resetKind, resetList, resetsOfList, resetStage, spentSpans, type LimitReset } from './resets.js'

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

describe('resetStage', () => {
  const now = new Date(AT)

  it.each([
    ['2030-01-04T10:00:01.000Z', 'far'],
    ['2030-01-04T10:00:00.000Z', 'soon'],
    ['2030-01-02T10:00:00.000Z', 'soon'],
    ['2030-01-02T09:59:59.000Z', 'last'],
    [null, 'far'],
  ])('a reset that ends at %s is %s', (expiresAt, stage) => {
    expect(resetStage(full(expiresAt), now, 3)).toBe(stage)
  })

  it('takes the days of the setting, the last day being there with any', () => {
    expect(resetStage(full('2030-01-06T10:00:00.000Z'), now, 7)).toBe('soon')
    expect(resetStage(full('2030-01-02T09:00:00.000Z'), now, 1)).toBe('last')
  })
})

describe('what a reset gives back', () => {
  const window = (usedPercentage: number) => ({ usedPercentage, resetsAt: '2030-01-03T00:00:00.000Z' })
  const limits = (fiveHour: number | null, sevenDay: number | null, fableWeek?: number): RateLimits => ({
    fiveHour: fiveHour === null ? null : window(fiveHour),
    sevenDay: sevenDay === null ? null : window(sevenDay),
    ...(fableWeek !== undefined && { models: { weeks: [{ model: 'Fable', ...window(fableWeek) }], updatedAt: AT } }),
    updatedAt: AT,
    source: 'usage',
  })

  it('names the used windows it empties, the week first', () => {
    expect(resetGives(limits(31.4, 64.2, 12), full(null))).toEqual([{ span: 'sevenDay', percent: 64 }, { span: 'fiveHour', percent: 31 }])
    expect(resetGives(limits(31, 64, 12), fable)).toEqual([{ span: 'model', model: 'Fable', percent: 12 }])
    expect(resetGives(limits(0.2, null), full(null))).toEqual([])
    expect(resetGives(null, full(null))).toEqual([])
  })

  it('is untouched while every window it empties is under a tenth', () => {
    expect(isUntouched(limits(9.4, 9.4, 80), full(null))).toBe(true)
    expect(isUntouched(limits(10, 0), full(null))).toBe(false)
    expect(isUntouched(limits(90, 90), { clears: [], expiresAt: null })).toBe(true)
  })

  it('tells the windows used up, the model\'s own week only for that model', () => {
    expect(spentSpans(limits(100, 100, 100), null)).toEqual(['fiveHour', 'sevenDay'])
    expect(spentSpans(limits(20, 60, 100), 'claude-fable-5')).toEqual(['model'])
    expect(spentSpans(limits(20, 60, 100), 'opus')).toEqual([])
    expect(spentSpans(null, 'opus')).toEqual([])
  })
})
