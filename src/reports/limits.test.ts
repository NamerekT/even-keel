import { describe, expect, it } from 'vitest'
import type { AccountEntry } from '../account/model.js'
import type { RateLimits } from '../limits/model.js'
import { accountIdOf, isNews, readingsOf, spentOver, unionMs, type LimitSample } from './limits.js'

const at = (time: string) => Date.parse(`2026-12-${time}:00Z`)
const sample = (when: string, used: number, resets: string | null, patch: Partial<LimitSample> = {}): LimitSample => ({
  account: 'claude:john.doe@example.com',
  window: 'fiveHour',
  at: at(when),
  used,
  size: null,
  unit: '%',
  resetsAt: resets === null ? null : at(resets),
  ...patch,
})
const [from, to] = [at('23T08:00'), at('24T08:00')]

describe('spentOver', () => {
  it('sums what each window of the period spent', () => {
    const samples = [sample('23T07:00', 20, '23T10:00'), sample('23T09:00', 50, '23T10:00'), sample('23T11:00', 10, '23T15:00'), sample('23T14:00', 100, '23T15:00')]
    expect(spentOver(samples, from, to)).toMatchObject({ spent: 130, now: 0 })
  })

  it('says how full the window still running is', () => {
    const week = [sample('22T00:00', 85, '26T00:00'), sample('24T01:00', 97, '26T00:00')]
    expect(spentOver(week, from, to)).toMatchObject({ spent: 12, now: 97 })
  })

  it('takes a reset moved by minutes for the same window, and an emptied meter for a reset ahead of time', () => {
    expect(spentOver([sample('23T07:00', 20, '26T10:00'), sample('23T09:00', 25, '26T10:03')], from, to)).toMatchObject({ spent: 5 })
    expect(spentOver([sample('23T07:00', 90, '26T10:00'), sample('23T09:00', 4, '26T10:00')], from, to)).toMatchObject({ spent: 4, now: 4 })
  })

  it('leaves out what came after the period', () => {
    expect(spentOver([sample('23T07:00', 20, '26T10:00'), sample('24T09:00', 60, '26T10:00')], from, to)).toMatchObject({ spent: 0, now: 20 })
  })

  it('does not take the first reading ever for spent', () => {
    expect(spentOver([sample('23T09:00', 60, '26T10:00'), sample('23T10:00', 61, '26T10:00')], from, to)).toMatchObject({ spent: 1 })
    expect(spentOver([], from, to)).toBeNull()
    expect(spentOver([sample('24T09:00', 60, '26T10:00')], from, to)).toBeNull()
  })

  it('does not take a balance topped up for money spent', () => {
    const money = (when: string, usd: number) => sample(when, -usd, null, { window: 'balance', unit: 'USD' })
    expect(spentOver([money('23T07:00', 5), money('23T09:00', 3), money('23T10:00', 23), money('23T11:00', 22)], from, to)).toMatchObject({ spent: 3, unit: 'USD' })
  })
})

describe('readingsOf', () => {
  const entry = (patch: Partial<AccountEntry>) => ({ key: 'work', agent: 'claude', status: { loggedIn: true, email: 'John.Doe@example.com' }, limits: null, ...patch }) as AccountEntry
  const limits = (patch: Partial<RateLimits>): RateLimits => ({ fiveHour: null, sevenDay: null, updatedAt: '2026-12-23T09:00:00.000Z', source: 'usage', ...patch })
  const reset = '2026-12-26T10:00:00.000Z'

  it('reads the windows, the models’ own weeks among them', () => {
    const read = readingsOf(entry({ limits: limits({ fiveHour: { usedPercentage: 5, resetsAt: reset }, sevenDay: { usedPercentage: 40, resetsAt: reset }, models: { weeks: [{ model: 'Fable', usedPercentage: 7, resetsAt: null }], updatedAt: reset } }) }))
    expect(read.map(({ window, used, unit }) => [window, used, unit])).toEqual([['fiveHour', 5, '%'], ['sevenDay', 40, '%'], ['model:Fable', 7, '%']])
    expect(read[0]!.account).toBe('claude:john.doe@example.com')
  })

  it('counts a month in what the provider counts it in', () => {
    const month = (window: object) => readingsOf(entry({ agent: 'copilot', limits: limits({ month: { usedPercentage: 14, resetsAt: reset, ...window } }) }))[0]
    expect(month({})).toMatchObject({ window: 'month', used: 14, unit: '%', size: null })
    expect(month({ used: 42, limit: 300 })).toMatchObject({ used: 42, unit: '', size: 300 })
    expect(month({ used: 4.1, limit: 20, currency: 'EUR' })).toMatchObject({ used: 4.1, unit: 'EUR', size: 20 })
  })

  it('reads the money of a key', () => {
    const read = readingsOf(entry({ key: 'main', status: null, apiKey: true, keyLimit: { remaining: 6, limit: 10, reset: 'monthly', at: reset }, balance: { usd: 12, at: reset } }))
    expect(read).toEqual([{ account: 'claude:main', window: 'key', used: 4, size: 10, unit: 'USD', resetsAt: null }])
  })

  it('takes two folders of one subscription for one account', () => {
    const pool = limits({ pool: 'chatgpt:acc-1' })
    expect(accountIdOf(entry({ agent: 'codex', limits: pool }))).toBe(accountIdOf(entry({ agent: 'opencode', key: 'other', status: null, limits: pool })))
  })
})

describe('isNews', () => {
  it('keeps a reading only when it says something new', () => {
    const last = sample('23T09:00', 0, '23T14:00')
    expect(isNews(undefined, last)).toBe(true)
    expect(isNews(last, sample('23T10:00', 0, '23T19:00'))).toBe(false)
    expect(isNews(last, sample('23T10:00', 3, '23T14:00'))).toBe(true)
    expect(isNews(sample('23T09:00', 3, '23T14:00'), sample('23T10:00', 3, '23T14:01'))).toBe(false)
    expect(isNews(sample('23T09:00', 3, '23T14:00'), sample('23T15:00', 3, '23T19:00'))).toBe(true)
  })
})

describe('unionMs', () => {
  it('counts sessions side by side once and cuts to the period', () => {
    expect(unionMs([[0, 10], [5, 20], [30, 40], [90, 200]], 2, 100)).toEqual({ ms: 38, times: 3 })
    expect(unionMs([], 0, 100)).toEqual({ ms: 0, times: 0 })
  })
})
