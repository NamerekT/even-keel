import { describe, expect, it } from 'vitest'
import { daysBetween, leftOf, typedClock, untilOf, whenOf } from './stopTime.js'

const now = new Date(2026, 11, 18, 20, 30)

describe('the time of a stop', () => {
  it('turns a pick into a moment of this time zone, and refuses a clock not like 09:00', () => {
    expect(untilOf({ day: 1, time: '09:00' }, now)).toEqual(new Date(2026, 11, 19, 9, 0))
    expect(untilOf({ day: 0, time: '23:59' }, now)).toEqual(new Date(2026, 11, 18, 23, 59))
    expect(untilOf({ day: 1, time: '9:00' }, now)).toBeNull()
    expect(untilOf({ day: 1, time: '24:00' }, now)).toBeNull()
  })

  it('gives an edited stop its day from today and its clock', () => {
    expect(whenOf(new Date(2026, 11, 20, 7, 5).toISOString(), now)).toEqual({ day: 2, time: '07:05' })
    expect(whenOf(new Date(2026, 11, 17, 7, 5).toISOString(), now)).toEqual({ day: 0, time: '07:05' })
  })

  it('puts the colon into the typed clock', () => {
    expect(typedClock('0930')).toBe('09:30')
    expect(typedClock('09:3')).toBe('09:3')
    expect(typedClock('9a')).toBe('9')
  })

  it('counts calendar days and what is left, up to a minute', () => {
    expect(daysBetween(now, new Date(2026, 11, 19, 0, 1))).toBe(1)
    expect(leftOf(new Date(2026, 11, 19, 6, 54, 30).toISOString(), now)).toEqual({ days: 0, hours: 10, minutes: 25 })
    expect(leftOf(new Date(2026, 11, 20, 21, 30).toISOString(), now)).toEqual({ days: 2, hours: 1, minutes: 0 })
    expect(leftOf(new Date(2026, 11, 18, 20, 0).toISOString(), now)).toEqual({ days: 0, hours: 0, minutes: 0 })
  })
})
