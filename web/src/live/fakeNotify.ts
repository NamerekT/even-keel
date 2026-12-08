import { DEFAULT_CHANNEL_EVENTS, NOTIFY_EVENT_KINDS, type NotifyEventKind, type NotifySettings, type NotifyView, type QuietHours } from '../../../src/notify/model.js'
import { notice } from '../../../src/notice/notice.js'
import type { EvenKeelState } from '../../../src/state.js'

/** Three channels of every state a card shows (BTN-123): a working one, an unchecked one, one that does not answer. */
export const FAKE_NOTIFICATIONS: NotifySettings = {
  channels: [
    { id: 'c0ffee00-0000-4000-8000-000000000001', kind: 'webpush', name: 'Браузер и телефон', address: '', events: [...NOTIFY_EVENT_KINDS] },
    { id: 'c0ffee00-0000-4000-8000-000000000002', kind: 'telegram', name: 'Telegram', address: '@example_keel_bot', events: NOTIFY_EVENT_KINDS.filter((kind) => kind !== 'limitSwitch' && kind !== 'queueEmpty') },
    { id: 'c0ffee00-0000-4000-8000-000000000003', kind: 'ntfy', name: 'ntfy', address: 'ntfy.example.com/ek-test', events: [...DEFAULT_CHANNEL_EVENTS] },
  ],
  quiet: { on: true, from: '23:00', to: '08:00', zone: null, urgent: false },
  preview: 'full',
}

/** `?notify=empty` — no channels, the block's empty state. */
export function fakeNotify(param: string | null): { settings: NotifySettings; view: NotifyView } {
  const settings = param === 'empty' ? { ...FAKE_NOTIFICATIONS, channels: [] } : FAKE_NOTIFICATIONS
  return {
    settings,
    view: {
      kinds: [],
      health: {
        'c0ffee00-0000-4000-8000-000000000001': { state: 'ok', error: null, at: '2026-12-08T08:00:00.000Z' },
        'c0ffee00-0000-4000-8000-000000000003': { state: 'failing', error: notice('notify.unknownKind', { kind: 'ntfy' }), at: '2026-12-08T08:00:00.000Z' },
      },
    },
  }
}

/** The "Notifications" group's commands in `dev:fake`; `null` — not one of them. */
export function fakeNotifyCommand(state: EvenKeelState, name: string, body: Record<string, unknown>): EvenKeelState | null {
  if (!name.startsWith('notify/')) return null
  const { config } = state
  const settings = config.shared.notifications ?? FAKE_NOTIFICATIONS
  const withSettings = (next: NotifySettings): EvenKeelState => ({ ...state, config: { ...config, shared: { ...config.shared, notifications: next } } })
  const channel = String(body.channel)
  const channels = (change: (each: NotifySettings['channels'][number]) => NotifySettings['channels'][number] | null) =>
    withSettings({ ...settings, channels: settings.channels.flatMap((each) => (each.id === channel ? [change(each)].filter((one) => one !== null) : [each])) })
  if (name === 'notify/events') return channels((each) => ({ ...each, events: body.events as NotifyEventKind[] }))
  if (name === 'notify/channel/rename') return channels((each) => ({ ...each, name: String(body.name) }))
  if (name === 'notify/channel/remove') return channels(() => null)
  if (name === 'notify/quiet') return withSettings({ ...settings, quiet: body.quiet as QuietHours })
  if (name === 'notify/preview') return withSettings({ ...settings, preview: body.preview as NotifySettings['preview'] })
  if (name === 'notify/project') {
    const project = String(body.project)
    return { ...state, config: { ...config, projects: { ...config.projects, [project]: { ...config.projects[project]!, notify: body.on as boolean } } } }
  }
  if (name === 'notify/channel/test') {
    const health = { ...state.notify?.health, [channel]: { state: 'ok' as const, error: null, at: new Date().toISOString() } }
    return { ...state, notify: { kinds: state.notify?.kinds ?? [], health } }
  }
  return state
}
