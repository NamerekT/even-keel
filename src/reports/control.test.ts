import { beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_QUIET, type NotifySettings } from '../notify/model.js'
import { memoryDatabase } from '../storage/memory.js'
import { reportsControl, type ReportsControl } from './control.js'
import { DEFAULT_REPORTS, type ReportData, type ReportSettings } from './model.js'
import { ReportStore } from './store.js'

const DATA: ReportData = {
  done: [],
  waits: [],
  workedMs: 0,
  ranOut: { times: 0, waitedMs: 0 },
  accounts: [{ id: 'claude:john@example.com', name: 'John', agent: 'claude', plan: null, fiveHour: null, week: { spent: 5, now: 5 }, models: [], month: null, ranOut: 0, waitedMs: 0 }],
  red: [],
  cost: null,
  missing: [],
}

let store: ReportStore
let control: ReportsControl
let saved: ReportSettings
let notifications: NotifySettings

beforeEach(async () => {
  store = new ReportStore(await memoryDatabase())
  saved = structuredClone(DEFAULT_REPORTS) as ReportSettings
  const channel = (id: string, events: NotifySettings['channels'][number]['events']) => ({ id, kind: 'ntfy', name: id, events }) as unknown as NotifySettings['channels'][number]
  notifications = { channels: [channel('a', ['ask']), channel('b', [])], quiet: DEFAULT_QUIET, preview: 'full', resetDays: 3 } as unknown as NotifySettings
  control = reportsControl({
    store,
    settings: () => saved,
    save: (_, settings) => void (saved = settings),
    notifications: () => notifications,
    saveNotifications: (settings) => void (notifications = settings),
    log: () => {},
  })
})

const events = () => notifications.channels.map((channel) => channel.events)

describe('the settings of reports', () => {
  it('turn the notifications of every channel on with the reports, once', () => {
    control.save('p1', { ...DEFAULT_REPORTS, on: true, zone: 'UTC' })
    expect(saved).toMatchObject({ on: true, zone: 'UTC' })
    expect(events()).toEqual([['ask', 'report'], ['report']])
    notifications = { ...notifications, channels: notifications.channels.map((channel) => ({ ...channel, events: ['ask'] })) }
    control.save('p1', { ...DEFAULT_REPORTS, on: true, zone: 'UTC', week: { on: true, day: 3, at: '09:00' } })
    expect(events()).toEqual([['ask'], ['ask']])
  })

  it('refuse a wrong field and write nothing', () => {
    expect(() => control.save('p1', { on: true, day: { at: '25:00' } })).toThrow()
    expect(saved.on).toBe(false)
    expect(events()).toEqual([['ask'], []])
  })
})

describe('one report', () => {
  const id = async () => {
    await store.add('p1', 'day', { at: 100, from: 0, to: 100 }, 'UTC', 100, DATA)
    return (await store.list('p1')).rows[0]!.id
  }

  it('is given only as its own project\'s', async () => {
    const report = await id()
    expect((await control.get('p1', report, true)).data.accounts).toHaveLength(1)
    await expect(control.get('p2', report, true)).rejects.toMatchObject({ notice: { code: 'reports.gone' } })
    await expect(control.get('p1', 'none', true)).rejects.toMatchObject({ notice: { code: 'reports.gone' } })
  })

  it('has no accounts for a person who may not see them', async () => {
    expect((await control.get('p1', await id(), false)).data.accounts).toEqual([])
  })
})
