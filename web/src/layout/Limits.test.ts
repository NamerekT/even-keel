import { afterEach, describe, expect, it } from 'vitest'
import { setLanguage } from '../i18n/index.js'
import { windowFact, windowValue } from './Limits.js'

const window = { usedPercentage: 4, resetsAt: '2026-12-01T00:00:00.000Z' }

describe('windowValue', () => {
  afterEach(() => setLanguage('en'))

  it('gives a counted allowance in a narrow column as the bare number, the word stays in the full form', () => {
    setLanguage('ru')
    expect(windowValue({ ...window, left: 192 }, 4, true)).toBe('192')
    expect(windowValue({ ...window, left: 192 }, 4)).toBe('осталось 192')
    setLanguage('en')
    expect(windowValue({ ...window, left: 192 }, 4, true)).toBe('192')
  })

  it('says a count of unknown size is spent this month and what is left is unknown, not read as what is left (BTN-2729)', () => {
    setLanguage('ru')
    expect(windowValue({ ...window, used: 12 }, 4, true)).toBe('потр. 12')
    expect(windowValue({ ...window, used: 1499.94 }, 0)).toBe('потрачено 1500, остаток неизвестен')
    expect(windowFact({ used: 12 })).toEqual(['Потрачено за месяц', '12, остаток неизвестен'])
  })

  it('gives a count of a known size as spent of the size, the narrow column as the share', () => {
    setLanguage('ru')
    expect(windowValue({ ...window, used: 1250.4, limit: 5000 }, 25)).toBe('1250 из 5000')
    expect(windowValue({ ...window, used: 1250.4, limit: 5000 }, 25, true)).toBe('25%')
    setLanguage('en')
    expect(windowValue({ ...window, used: 1250, limit: 5000 }, 25)).toBe('1250 of 5000')
  })

  it('gives money in its currency, cents kept, in the page language (EKR-193)', () => {
    const seat = { ...window, used: 12.5, limit: 400, currency: 'USD' }
    expect(windowValue(seat, 3)).toBe('$12.50 of $400.00')
    expect(windowValue(seat, 3, true)).toBe('3%')
    expect(windowFact(seat)).toEqual(['Used', '$12.50 of $400.00'])
    expect(windowValue({ ...window, used: 12.5, currency: 'USD' }, 0)).toBe('$12.50 used')
    expect(windowFact({ ...window, used: 12.5, currency: 'USD' })).toEqual(['Used', '$12.50'])
    setLanguage('ru')
    expect(windowValue(seat, 3).replace(/\s/g, ' ')).toBe('12,50 $ из 400,00 $')
  })
})
