import { describe, expect, it } from 'vitest'
import { noticeOf } from '../notice/notice.js'
import { DEFAULT_NOTIFY } from './model.js'
import { notifySettingsOf } from './settings.js'

const fieldOf = (value: unknown) => {
  try {
    notifySettingsOf(value)
  } catch (error) {
    const notice = noticeOf(error)
    return `${notice.code} ${(notice.params as { field: string }).field}`
  }
  return 'passed'
}

const channel = { id: 'c1', kind: 'telegram', name: ' Phone ', address: '@bot', events: ['ask', 'red'] }

describe('notifySettingsOf', () => {
  it('fills the defaults in for no value', () => {
    expect(notifySettingsOf(undefined)).toEqual(DEFAULT_NOTIFY)
    expect(notifySettingsOf({})).toEqual(DEFAULT_NOTIFY)
  })

  it('keeps a channel of a kind this version does not know, its name trimmed', () => {
    const parsed = notifySettingsOf({ channels: [{ ...channel, kind: 'pager' }] })
    expect(parsed.channels).toEqual([{ id: 'c1', kind: 'pager', name: 'Phone', address: '@bot', events: ['ask', 'red'] }])
  })

  it('drops events a later version no longer has and repeats', () => {
    expect(notifySettingsOf({ channels: [{ ...channel, events: ['ask', 'gone', 'ask'] }] }).channels[0]!.events).toEqual(['ask'])
  })

  it('reads quiet hours past midnight with their zone', () => {
    const quiet = { on: true, from: '22:30', to: '07:00', zone: 'Europe/Berlin', urgent: true }
    expect(notifySettingsOf({ quiet, preview: 'none' })).toMatchObject({ quiet, preview: 'none' })
  })

  it('names the wrong field', () => {
    expect(fieldOf([])).toBe('config.notifications notifications')
    expect(fieldOf({ channels: [{ ...channel, events: 'ask' }] })).toBe('config.notifications channels[0].events')
    expect(fieldOf({ channels: [channel, channel] })).toBe('config.notifications channels.c1')
    expect(fieldOf({ quiet: { from: '24:00' } })).toBe('config.notifications quiet.from')
    expect(fieldOf({ quiet: { zone: 'Mars/Olympus' } })).toBe('config.notifications quiet.zone')
    expect(fieldOf({ preview: 'all' })).toBe('config.notifications preview')
  })

  it('takes a whole number of days before a limit reset ends, 1 to 30 (BTN-981)', () => {
    expect(notifySettingsOf({ resetDays: 7 }).resetDays).toBe(7)
    for (const resetDays of [0, 31, 2.5, '3']) expect(fieldOf({ resetDays })).toBe('config.notifications resetDays')
  })
})
