import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { formatAgo, formatAgoLong, formatAgoShort, formatClock, formatElapsed, formatFullTime, formatLineTime, formatMoment, formatSpan, formatSavedTokens, formatStamp, formatTokens, formatTook, minuteMarks } from './format.js'
import { setLanguage } from './i18n/index.js'

setLanguage('ru')

const now = new Date('2026-01-01T12:00:00.000Z')
const later = (ms: number) => new Date(now.getTime() + ms).toISOString()
const earlier = (ms: number) => new Date(now.getTime() - ms).toISOString()

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

describe('formatSpan', () => {
  it('shows days and hours past a day, units against the numbers', () => {
    expect(formatSpan(later(3 * DAY + 4 * HOUR + 20 * MIN), now)).toBe('3д 4ч')
  })

  it('drops zero hours after days', () => {
    expect(formatSpan(later(2 * DAY + 10 * MIN), now)).toBe('2д')
  })

  it('shows hours and minutes under a day', () => {
    expect(formatSpan(later(2 * HOUR + 14 * MIN + 30_000), now)).toBe('2ч 14м')
  })

  it('drops zero minutes after hours', () => {
    expect(formatSpan(later(5 * HOUR), now)).toBe('5ч')
  })

  it('shows minutes under an hour', () => {
    expect(formatSpan(later(12 * MIN + 59_000), now)).toBe('12м')
  })

  it('shows under a minute for the last seconds and for a moment already past', () => {
    expect(formatSpan(later(30_000), now)).toBe('<1м')
    expect(formatSpan(earlier(5_000), now)).toBe('<1м')
  })
})

describe('formatAgo', () => {
  it('says just now for the first seconds and for a clock slightly ahead', () => {
    expect(formatAgo(earlier(4_000), now)).toBe('только что')
    expect(formatAgo(later(2_000), now)).toBe('только что')
  })

  it('counts seconds, then minutes, then hours, then days', () => {
    expect(formatAgo(earlier(12_000), now)).toBe('12 с назад')
    expect(formatAgo(earlier(3 * MIN + 40_000), now)).toBe('3 мин назад')
    expect(formatAgo(earlier(2 * HOUR + 50 * MIN), now)).toBe('2 ч назад')
    expect(formatAgo(earlier(3 * DAY + 5 * HOUR), now)).toBe('3 д назад')
  })
})

describe('formatAgoLong', () => {
  afterEach(() => setLanguage('ru'))
  const local = new Date(2026, 5, 15, 12, 0)
  const before = (ms: number) => new Date(local.getTime() - ms).toISOString()

  it('says the time since a message in whole words until a week, with the forms of the language (BTN-1954)', () => {
    const cases = [59_000, 59 * MIN, 23 * HOUR, 6 * DAY + 23 * HOUR].map((ms) => formatAgoLong(before(ms), local))
    expect(cases).toEqual(['только что', '59 минут назад', '23 часа назад', '6 дней назад'])
    expect(formatAgoLong(before(25 * MIN), local)).toBe('25 минут назад')
    expect(formatAgoLong(new Date(local.getTime() + 3_000).toISOString(), local)).toBe('только что')
    setLanguage('en')
    expect([59_000, MIN, 59 * MIN, HOUR, 23 * HOUR, 6 * DAY + 23 * HOUR].map((ms) => formatAgoLong(before(ms), local))).toEqual([
      'just now',
      '1 minute ago',
      '59 minutes ago',
      '1 hour ago',
      '23 hours ago',
      '6 days ago',
    ])
  })

  it('gives a date from a week on, with the year only when it is not this one', () => {
    expect(formatAgoLong(before(7 * DAY), local)).toBe('8 июн.')
    expect(formatAgoLong(new Date(2025, 11, 24, 9, 0).toISOString(), local)).toBe('24 дек. 2025 г.')
    setLanguage('en')
    expect(formatAgoLong(before(7 * DAY), local)).toBe('Jun 8')
    expect(formatAgoLong(new Date(2025, 11, 24, 9, 0).toISOString(), local)).toBe('Dec 24, 2025')
  })
})

describe('in English', () => {
  beforeEach(() => setLanguage('en'))
  afterEach(() => setLanguage('ru'))

  it('uses English units', () => {
    expect(formatSpan(later(2 * HOUR + 14 * MIN + 30_000), now)).toBe('2h 14m')
    expect(formatAgo(earlier(4_000), now)).toBe('just now')
    expect(formatAgo(earlier(3 * MIN + 40_000), now)).toBe('3 min ago')
    expect(formatClock(2 * DAY + 3 * HOUR + 4 * MIN)).toBe('2 d 3:04:00')
  })

  it('formats dates in English', () => {
    const today = new Date(2026, 8, 27, 12, 0)
    expect(formatMoment(new Date(2026, 9, 3, 14, 59).toISOString(), today)).toMatch(/Oct 3/)
  })
})

describe('formatTokens', () => {
  it('keeps small counts whole and rounds the rest to thousands or millions', () => {
    expect(formatTokens(800)).toBe('800')
    expect(formatTokens(61_400)).toBe('61k')
    expect(formatTokens(599_600)).toBe('600k')
    expect(formatTokens(1_240_000)).toBe('1.2M')
    expect(formatTokens(2_000_000)).toBe('2M')
  })
})

describe('formatSavedTokens', () => {
  afterEach(() => setLanguage('ru'))

  it('keeps a tenth of a thousand with the language decimal mark, as the compaction divider says it (BTN-1703)', () => {
    expect(formatSavedTokens(199_318)).toBe('199,3k')
    expect(formatSavedTokens(850)).toBe('850')
    expect(formatSavedTokens(12_000)).toBe('12k')
    expect(formatSavedTokens(1_250_000)).toBe('1,3M')
    setLanguage('en')
    expect(formatSavedTokens(199_318)).toBe('199.3k')
  })
})

describe('formatClock', () => {
  it('shows minutes and seconds under an hour', () => {
    expect(formatClock(0)).toBe('0:00')
    expect(formatClock(7_900)).toBe('0:07')
    expect(formatClock(42 * MIN + 13_000)).toBe('42:13')
  })

  it('adds hours past an hour and days past a day', () => {
    expect(formatClock(HOUR + 2 * MIN + 5_000)).toBe('1:02:05')
    expect(formatClock(2 * DAY + 3 * HOUR + 4 * MIN)).toBe('2 д 3:04:00')
  })

  it('never goes below zero when the clocks disagree', () => {
    expect(formatClock(-3_000)).toBe('0:00')
  })
})

describe('formatTook', () => {
  it('writes seconds under a minute, then a clock, and nothing under a second (BTN-1303)', () => {
    expect(formatTook(999)).toBeNull()
    expect(formatTook(4_700)).toBe('4 с')
    expect(formatTook(59_999)).toBe('59 с')
    expect(formatTook(MIN + 35_000)).toBe('1:35')
    expect(formatTook(HOUR + 2 * MIN + 5_000)).toBe('1:02:05')
  })
})

describe('formatElapsed', () => {
  it('counts seconds, then minutes with seconds, then hours with minutes, units against the numbers', () => {
    expect(formatElapsed(23_400)).toBe('23с')
    expect(formatElapsed(MIN + 5_000)).toBe('1м 05с')
    expect(formatElapsed(2 * HOUR + 3 * MIN + 40_000)).toBe('2ч 03м')
  })

  it('never goes below zero when the clocks disagree', () => {
    expect(formatElapsed(-3_000)).toBe('0с')
  })
})

describe('formatMoment', () => {
  const today = new Date(2026, 8, 27, 12, 0)

  it('gives only the clock time for a moment later today', () => {
    expect(formatMoment(new Date(2026, 8, 27, 19, 49).toISOString(), today)).toBe('19:49')
  })

  it('adds the date for a moment on another day', () => {
    const text = formatMoment(new Date(2026, 9, 3, 14, 59).toISOString(), today)
    expect(text).toMatch(/3 окт/)
    expect(text).toMatch(/14:59/)
  })

  it('keeps a 24-hour clock in English, today and on another day', () => {
    setLanguage('en')
    try {
      expect(formatMoment(new Date(2026, 8, 27, 18, 36).toISOString(), today)).toBe('18:36')
      const text = formatMoment(new Date(2026, 9, 3, 18, 36).toISOString(), today)
      expect(text).toMatch(/18:36/)
      expect(text).not.toMatch(/AM|PM/)
    } finally {
      setLanguage('ru')
    }
  })
})

describe('formatLineTime', () => {
  afterEach(() => setLanguage('ru'))

  it('is hours and minutes on a 24-hour clock, without seconds or AM/PM, in English too', () => {
    setLanguage('en')
    expect(formatLineTime(new Date(2026, 9, 30, 16, 5, 45).toISOString())).toBe('16:05')
  })
})

describe('formatStamp', () => {
  const today = new Date(2026, 9, 31, 12, 0)
  afterEach(() => setLanguage('ru'))

  it('gives only the time for a moment of today', () => {
    expect(formatStamp(new Date(2026, 9, 31, 8, 8).toISOString(), today)).toBe('08:08')
  })

  it('gives only a short date for an earlier day', () => {
    setLanguage('en')
    expect(formatStamp(new Date(2026, 9, 30, 8, 8).toISOString(), today)).toBe('Oct 30')
  })
})

describe('formatAgoShort', () => {
  afterEach(() => setLanguage('ru'))

  it('counts the last day short and gives a date from 24 hours on', () => {
    setLanguage('en')
    const at = new Date(2026, 10, 30, 1, 0)
    const after = (ms: number) => new Date(at.getTime() + ms)
    expect(formatAgoShort(at.toISOString(), after(59_000))).toBe('just now')
    expect(formatAgoShort(at.toISOString(), after(MIN))).toBe('1m ago')
    expect(formatAgoShort(at.toISOString(), after(59 * MIN + 59_000))).toBe('59m ago')
    expect(formatAgoShort(at.toISOString(), after(HOUR))).toBe('1h ago')
    expect(formatAgoShort(at.toISOString(), after(23 * HOUR + 59 * MIN))).toBe('23h ago')
    expect(formatAgoShort(at.toISOString(), after(DAY))).toBe('Nov 30')
  })

  it('writes the units in Russian with a space', () => {
    expect(formatAgoShort(earlier(30_000), now)).toBe('только что')
    expect(formatAgoShort(earlier(35 * MIN), now)).toBe('35 мин назад')
    expect(formatAgoShort(earlier(HOUR + 20 * MIN), now)).toBe('1 ч назад')
  })

  it('takes a moment a little ahead of the clock for now', () => {
    expect(formatAgoShort(later(5_000), now)).toBe('только что')
  })
})

describe('formatFullTime', () => {
  it('has the date and the seconds', () => {
    const text = formatFullTime(new Date(2026, 9, 30, 9, 29, 45).toISOString())
    expect(text).toMatch(/30 окт/)
    expect(text).toMatch(/09:29:45/)
  })
})

describe('minuteMarks', () => {
  const at = (minute: number, second: number) => new Date(2026, 9, 30, 9, minute, second).toISOString()

  it('marks a line whose minute differs from the line before, and the first', () => {
    expect(minuteMarks([at(29, 1), at(29, 40), at(30, 5), at(30, 6), at(31, 0)])).toEqual([true, false, true, false, true])
  })

  it('skips a line without a time and compares with the last line that had one', () => {
    expect(minuteMarks(['', at(29, 1), '', at(29, 40), at(32, 0)])).toEqual([false, true, false, false, true])
  })
})
