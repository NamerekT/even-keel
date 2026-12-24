import { describe, expect, it } from 'vitest'
import type { ActionOutcome } from './actions.js'
import { notifyControl } from './control.js'
import { DEFAULT_NOTIFY, type NotifySettings } from './model.js'
import { deviceIdOf } from './webpush/devices.js'

function setup(outcome: ActionOutcome = 'done') {
  let settings: NotifySettings = { ...DEFAULT_NOTIFY, channels: [{ id: 'c1', kind: 'ntfy', name: 'Phone', address: '', events: ['ask'] }] }
  const forgot: string[] = []
  const projects: [string, boolean][] = []
  const control = notifyControl({
    settings: () => settings,
    save: (next) => (settings = next),
    saveProject: (project, on) => projects.push([project, on]),
    test: async () => {},
    perform: async () => outcome,
    forget: (channel) => forgot.push(channel),
    push: {
      key: () => ({ channel: 'c2', key: 'k' }),
      add: (subscription) => pushed.push(subscription.endpoint),
      remove: (device) => pushed.push(`-${device}`),
    },
    apps: { join: () => () => {} },
    telegram: {
      start: async (token) => void telegram.push(`start ${token}`),
      connect: () => void telegram.push('connect'),
      cancel: () => void telegram.push('cancel'),
    },
    oneway: async (kind) => `new-${kind}`,
    dismissed: (tag, device) => dismissed.push([tag, device]),
    log: () => {},
  })
  const pushed: string[] = []
  const telegram: string[] = []
  const dismissed: [string, string][] = []
  return { control, settings: () => settings, forgot, projects, pushed, telegram, dismissed }
}

describe('notifyControl', () => {
  it('writes a channel\'s column, each event once, an unknown one dropped', () => {
    const { control, settings } = setup()
    control.events('c1', ['red', 'red', 'update', 'nope' as never])
    expect(settings().channels[0]!.events).toEqual(['red', 'update'])
  })

  it('renames and removes a channel, its secrets going with it', () => {
    const { control, settings, forgot } = setup()
    control.rename('c1', '  Laptop ')
    expect(settings().channels[0]!.name).toBe('Laptop')
    control.remove('c1')
    expect(settings().channels).toEqual([])
    expect(forgot).toEqual(['c1'])
  })

  it('refuses a channel it does not know', () => {
    const { control } = setup()
    expect(() => control.rename('c9', 'x')).toThrow('no notification channel c9')
    expect(() => control.remove('c9')).toThrow('no notification channel c9')
  })

  it('refuses quiet hours in a zone the server does not know', () => {
    const { control, settings } = setup()
    expect(() => control.quiet({ ...DEFAULT_NOTIFY.quiet, on: true, zone: 'Mars/Olympus' })).toThrow('Mars/Olympus is not a time zone')
    control.quiet({ ...DEFAULT_NOTIFY.quiet, on: true, zone: 'Europe/Kyiv' })
    expect(settings().quiet.zone).toBe('Europe/Kyiv')
  })

  it('writes the days before a limit reset ends, the rest kept', () => {
    const { control, settings } = setup()
    control.resets(7)
    expect(settings()).toMatchObject({ resetDays: 7, preview: 'full', channels: [{ id: 'c1' }] })
  })

  it('says an action came too late or is not known', async () => {
    await expect(setup('closed').control.act('a1', '0', 'Phone')).rejects.toThrow('the question is already closed')
    await expect(setup('unknown').control.act('a1', '0', 'Phone')).rejects.toThrow('no longer known')
    await expect(setup('done').control.act('a1', '0', 'Phone')).resolves.toBeUndefined()
  })

  it('hands the browsers of Web Push to its device list', () => {
    const { control, pushed } = setup()
    expect(control.pushKey()).toEqual({ channel: 'c2', key: 'k' })
    control.pushAdd({ endpoint: 'https://push.example.com/a', keys: { p256dh: 'p', auth: 'a' } }, undefined)
    control.pushRemove('d1')
    expect(pushed).toEqual(['https://push.example.com/a', '-d1'])
  })

  it('tells the notifier which browser swiped a notification away, by its device id (BTN-2157)', () => {
    const { control, dismissed } = setup()
    control.pushDismissed('tag-1', 'https://push.example.com/a')
    expect(dismissed).toEqual([['tag-1', deviceIdOf('https://push.example.com/a')]])
  })

  it('hands the three steps of connecting a Telegram bot to its channels', async () => {
    const { control, telegram } = setup()
    await control.telegramStart('123:abc')
    control.telegramConnect()
    control.telegramCancel()
    expect(telegram).toEqual(['start 123:abc', 'connect', 'cancel'])
  })

  it('writes a project\'s "Send"', () => {
    const { control, projects } = setup()
    control.project('id-abc', false)
    expect(projects).toEqual([['id-abc', false]])
  })
})
