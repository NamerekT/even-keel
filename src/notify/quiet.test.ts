import { describe, expect, it } from 'vitest'
import { DEFAULT_QUIET } from './model.js'
import { isQuiet, localTime } from './quiet.js'

// 2026-12-08 is winter: Berlin is UTC+1, New York UTC-5.
const utc = (time: string) => new Date(`2026-12-08T${time}:00Z`)

describe('quiet hours', () => {
  const night = { ...DEFAULT_QUIET, on: true, from: '23:00', to: '07:00', zone: 'Europe/Berlin' }

  it('reads the time in the zone set, not the server\'s', () => {
    expect(localTime('Europe/Berlin', utc('22:30'))).toBe('23:30')
    expect(localTime('America/New_York', utc('03:05'))).toBe('22:05')
  })

  it('runs past midnight, the start in and the end out', () => {
    expect(isQuiet(night, utc('21:59'))).toBe(false)
    expect(isQuiet(night, utc('22:00'))).toBe(true)
    expect(isQuiet(night, utc('03:00'))).toBe(true)
    expect(isQuiet(night, utc('06:00'))).toBe(false)
  })

  it('holds within a day too', () => {
    const lunch = { ...night, from: '12:00', to: '13:00' }
    expect(isQuiet(lunch, utc('11:30'))).toBe(true)
    expect(isQuiet(lunch, utc('12:00'))).toBe(false)
  })

  it('is off when turned off, without a zone or with no time between the ends', () => {
    expect(isQuiet({ ...night, on: false }, utc('03:00'))).toBe(false)
    expect(isQuiet({ ...night, zone: null }, utc('03:00'))).toBe(false)
    expect(isQuiet({ ...night, to: '23:00' }, utc('03:00'))).toBe(false)
  })
})
