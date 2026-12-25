import { describe, expect, it } from 'vitest'
import { DEFAULT_REPORTS, type ReportSettings } from './model.js'
import { arrivals, coveredDays, nextArrival } from './schedule.js'

const settings = (patch: Partial<Omit<ReportSettings, 'day' | 'week'>> & { day?: Partial<ReportSettings['day']>; week?: Partial<ReportSettings['week']> } = {}): ReportSettings => ({
  ...DEFAULT_REPORTS,
  on: true,
  zone: 'UTC',
  ...patch,
  day: { ...DEFAULT_REPORTS.day, ...patch.day },
  week: { ...DEFAULT_REPORTS.week, ...patch.week },
})
const ms = (at: string) => Date.parse(at)
const shown = (list: ReturnType<typeof arrivals>) => list.map(({ at, from, to }) => [at, from, to].map((each) => new Date(each).toISOString().slice(0, 16)))

describe('arrivals', () => {
  it('gives the last 24 hours at the time of the report', () => {
    expect(shown(arrivals(settings(), 'day', ms('2026-12-24T07:00Z'), ms('2026-12-24T08:00Z')))).toEqual([['2026-12-24T08:00', '2026-12-23T08:00', '2026-12-24T08:00']])
  })

  it('leaves out the moment already told of and takes the one that has just come', () => {
    expect(arrivals(settings(), 'day', ms('2026-12-24T08:00Z'), ms('2026-12-25T07:59Z'))).toEqual([])
    expect(arrivals(settings(), 'day', ms('2026-12-24T08:00Z'), ms('2026-12-25T08:00Z'))).toHaveLength(1)
  })

  it.each([
    ['a night', { at: '08:00', from: '22:00', to: '08:00' }, '2026-12-23T22:00', '2026-12-24T08:00'],
    ['a working day of the day before', { at: '08:00', from: '09:00', to: '18:00' }, '2026-12-23T09:00', '2026-12-23T18:00'],
    ['a working day that has just ended', { at: '18:00', from: '09:00', to: '18:00' }, '2026-12-24T09:00', '2026-12-24T18:00'],
    ['a stretch over midnight that ended yesterday', { at: '08:00', from: '20:00', to: '09:00' }, '2026-12-22T20:00', '2026-12-23T09:00'],
  ])('covers %s', (_name, day, from, to) => {
    const [found] = shown(arrivals(settings({ day }), 'day', ms('2026-12-24T00:00Z'), ms('2026-12-24T23:59Z')))
    expect(found!.slice(1)).toEqual([from, to])
  })

  it('goes by the zone of the person, over a change of the clock too', () => {
    // Berlin goes to winter time on 25 October 2026 at 03:00.
    const found = shown(arrivals(settings({ zone: 'Europe/Berlin' }), 'day', ms('2026-10-24T12:00Z'), ms('2026-10-26T12:00Z')))
    expect(found).toEqual([
      ['2026-10-25T07:00', '2026-10-24T06:00', '2026-10-25T07:00'],
      ['2026-10-26T07:00', '2026-10-25T07:00', '2026-10-26T07:00'],
    ])
  })

  it('gives the week on its day, about the seven days before', () => {
    const found = arrivals(settings({ week: { on: true, day: 1, at: '09:30' } }), 'week', ms('2026-12-15T00:00Z'), ms('2026-12-22T00:00Z'))
    expect(shown(found)).toEqual([['2026-12-21T09:30', '2026-12-14T09:30', '2026-12-21T09:30']])
  })

  it('has every day of two months away', () => {
    expect(arrivals(settings(), 'day', ms('2026-10-20T08:00Z'), ms('2026-12-20T09:00Z'))).toHaveLength(61)
  })

  it('gives nothing while the reports, the kind or the zone are off', () => {
    const [after, now] = [ms('2026-12-01T00:00Z'), ms('2026-12-24T09:00Z')]
    expect(arrivals(settings({ on: false }), 'day', after, now)).toEqual([])
    expect(arrivals(settings({ zone: null }), 'day', after, now)).toEqual([])
    expect(arrivals(settings({ day: { on: false } }), 'day', after, now)).toEqual([])
    expect(arrivals(settings(), 'week', after, now)).toEqual([])
  })
})

describe('nextArrival', () => {
  it('names the first report to come, of either kind', () => {
    expect(nextArrival(settings(), ms('2026-12-24T12:00Z'))).toBe(ms('2026-12-25T08:00Z'))
    expect(nextArrival(settings({ day: { on: false }, week: { on: true, day: 5, at: '10:00' } }), ms('2026-12-25T10:00Z'))).toBe(ms('2027-01-01T10:00Z'))
    expect(nextArrival(settings({ on: false }), ms('2026-12-24T12:00Z'))).toBeNull()
  })
})

describe('coveredDays', () => {
  it('counts the days back from the one the report comes on', () => {
    expect(coveredDays({ on: true, at: '08:00', from: '08:00', to: '08:00' })).toEqual({ from: 1, to: 0 })
    expect(coveredDays({ on: true, at: '08:00', from: '09:00', to: '18:00' })).toEqual({ from: 1, to: 1 })
    expect(coveredDays({ on: true, at: '08:00', from: '20:00', to: '09:00' })).toEqual({ from: 2, to: 1 })
    expect(coveredDays({ on: true, at: '18:00', from: '09:00', to: '18:00' })).toEqual({ from: 0, to: 0 })
  })
})
