import { describe, expect, it } from 'vitest'
import { resetTimeOf, withResetIn } from './reset.js'

describe('resetTimeOf', () => {
  it('anchors an OpenCode Go relative reset to the refusal, including on reread', () => {
    const text = 'weekly usage limit reached. It will reset in 5 days 10 hours. To continue using this model now, enable usage from your available balance'
    expect(resetTimeOf(text, '2030-01-01T00:00:00Z')).toBe('2030-01-06T10:00:00.000Z')
    expect(resetTimeOf('usage limit reached. It will reset in 1 hour 2 minutes 3 seconds.', '2030-01-01T00:00:00Z')).toBe('2030-01-01T01:02:03.000Z')
    expect(resetTimeOf('usage limit reached. It will reset in soon.', '2030-01-01T00:00:00Z')).toBeNull()
    expect(resetTimeOf(text, 'bad date')).toBeNull()
  })

  it.each([
    ['2030-01-01T05:03:00Z', 'Rate limit exceeded', 'Rate limit exceeded. The limit resets in 5 hours 3 minutes.', '2030-01-01T05:03:00.000Z'],
    ['2030-01-03T00:00:01Z', 'Slow down!', 'Slow down! The limit resets in 2 days 1 minute.', '2030-01-03T00:01:00.000Z'],
    ['2030-01-01T00:00:20.500Z', 'Busy.', 'Busy. The limit resets in 21 seconds.', '2030-01-01T00:00:21.000Z'],
  ])('writes a reset at %s into a text without one, to read it back', (resetsAt, text, written, read) => {
    const at = '2030-01-01T00:00:00Z'
    expect(withResetIn(text, at, resetsAt)).toBe(written)
    expect(resetTimeOf(written, at)).toBe(read)
  })

  it('leaves a text that names its reset, and a reset already gone by', () => {
    const named = 'usage limit reached. It will reset in 1 hour.'
    expect(withResetIn(named, '2030-01-01T00:00:00Z', '2030-01-01T05:00:00Z')).toBe(named)
    expect(withResetIn('Busy.', '2030-01-01T00:00:00Z', '2030-01-01T00:00:00Z')).toBe('Busy.')
  })
  it('reads a clock time in the named zone on the day of the limit', () => {
    expect(resetTimeOf("You've hit your session limit · resets 7:20pm (Europe/Berlin)", '2026-09-27T14:39:02.453Z')).toBe(
      '2026-09-27T17:20:00.000Z',
    )
  })

  it('rolls a time already passed that day over to the next day', () => {
    expect(resetTimeOf('resets 1am (Europe/Berlin)', '2026-09-27T21:00:00.000Z')).toBe('2026-09-27T23:00:00.000Z')
  })

  it('reads a dated reset with the offset of that date', () => {
    expect(resetTimeOf("You've hit your weekly limit · resets Oct 30, 9am (Europe/Berlin)", '2026-10-27T10:00:00.000Z')).toBe(
      '2026-10-30T08:00:00.000Z',
    )
  })

  it('reads the explicit UTC date of an API spending limit without using the machine zone', () => {
    expect(resetTimeOf('You will regain access on 2026-11-01 at 00:00 UTC.', '2026-10-25T10:00:00Z')).toBe('2026-11-01T00:00:00.000Z')
    expect(resetTimeOf('regain access on 2027-01-01 at 13:45 UTC', '2026-12-31T10:00:00Z')).toBe('2027-01-01T13:45:00.000Z')
    for (const date of ['2026-02-30 at 00:00', '2026-11-01 at 24:00', '2026-11-01 at 00:60']) {
      expect(resetTimeOf(`regain access on ${date} UTC`, '2026-01-01T10:00:00Z')).toBeNull()
    }
    expect(resetTimeOf('regain access on 2026-11-01 at 00:00 UTC', '2026-11-01T00:00:01Z')).toBeNull()
  })

  it('reads 12am and 12pm', () => {
    expect(resetTimeOf('resets 12pm (UTC)', '2026-09-27T08:00:00.000Z')).toBe('2026-09-27T12:00:00.000Z')
    expect(resetTimeOf('resets 12am (UTC)', '2026-09-27T08:00:00.000Z')).toBe('2026-09-28T00:00:00.000Z')
  })

  it("reads Codex's refusal in the local zone, dated with a year or a bare time of the same day", () => {
    const refusal = 'You’ve hit your usage limit. To continue using Codex, start a free trial of Plus today, or try again at Nov 16th, 2026 10:12 PM.'
    expect(resetTimeOf(refusal, '2026-10-25T12:00:00.000Z')).toBe(new Date(2026, 10, 16, 22, 12).toISOString())
    expect(resetTimeOf('try again at Jan 2nd, 2027 9:05 AM.', '2026-12-30T12:00:00.000Z')).toBe(new Date(2027, 0, 2, 9, 5).toISOString())
    const at = new Date(2026, 9, 25, 9, 0).toISOString()
    expect(resetTimeOf("You've hit your usage limit. Upgrade to Pro, or try again at 3:46 PM.", at)).toBe(new Date(2026, 9, 25, 15, 46).toISOString())
  })

  it("keeps a bare Codex time just passed on its day: Codex rounds the reset down to the minute", () => {
    const at = new Date(2026, 9, 27, 12, 55, 12).toISOString()
    expect(resetTimeOf("You've hit your usage limit. Upgrade to Pro, or try again at 12:55 PM.", at)).toBe(
      new Date(2026, 9, 27, 12, 55).toISOString(),
    )
  })

  it('gives up on text without a reset time or with an unknown zone', () => {
    expect(resetTimeOf('API Error: 529 overloaded', '2026-09-27T14:39:02.453Z')).toBeNull()
    expect(resetTimeOf('resets 7pm (Mars/Olympus)', '2026-09-27T14:39:02.453Z')).toBeNull()
  })
})
