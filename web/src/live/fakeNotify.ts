import { DEFAULT_CHANNEL_EVENTS, NOTIFY_EVENT_KINDS, type NotifyEventKind, type NotifySettings, type NotifyView, type PushChannelView, type PushDeviceView, type QuietHours, type TelegramPendingView } from '../../../src/notify/model.js'
import { fail, notice } from '../../../src/notice/notice.js'
import type { EvenKeelState } from '../../../src/state.js'
import { setPushBrowser, type PushSupport } from '../pages/webPush.js'

const PUSH_CHANNEL = 'c0ffee00-0000-4000-8000-000000000001'
const PUSH_KEY = 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U'
/** This browser's device in `dev:fake`. */
const THIS_DEVICE = 'fakeThisBrowserDevice0'

/** Three channels of every state a card shows (BTN-123): a working one, an unchecked one, one that does not answer. */
export const FAKE_NOTIFICATIONS: NotifySettings = {
  channels: [
    { id: PUSH_CHANNEL, kind: 'webpush', name: 'Браузер и телефон', address: '', events: [...NOTIFY_EVENT_KINDS] },
    { id: 'c0ffee00-0000-4000-8000-000000000002', kind: 'telegram', name: 'Telegram', address: '@example_keel_bot', events: NOTIFY_EVENT_KINDS.filter((kind) => kind !== 'limitSwitch' && kind !== 'queueEmpty') },
    { id: 'c0ffee00-0000-4000-8000-000000000003', kind: 'ntfy', name: 'ntfy', address: 'ntfy.example.com/ek-test', events: [...DEFAULT_CHANNEL_EVENTS] },
  ],
  quiet: { on: true, from: '23:00', to: '08:00', zone: null, urgent: false },
  preview: 'full',
  resetDays: 3,
}

const FAKE_DEVICES: PushDeviceView[] = [
  { id: THIS_DEVICE, browser: 'Chrome', system: 'Windows', at: '2026-12-08T08:00:00.000Z' },
  { id: 'fakeAndroidPhoneDevice', browser: 'Chrome', system: 'Android', at: '2026-12-07T19:30:00.000Z' },
  { id: 'fakeIphoneHomeScreenDv', browser: 'Safari', system: 'iPhone', at: '2026-12-06T21:10:00.000Z' },
]

/**
 * This browser as `?push=` says (BTN-2033): `off` — not turned on here; `insecure`, `iosBrowser`, `blocked`,
 * `unsupported` — cannot be; `app` — the desktop app, turned on; without it this browser is one of the channel's devices.
 */
function fakeBrowser(param: string | null): void {
  let device: string | null = param === null || param === 'app' ? THIS_DEVICE : null
  const support: PushSupport = param === 'insecure' || param === 'iosBrowser' || param === 'blocked' || param === 'unsupported' ? param : 'ok'
  setPushBrowser({
    app: param === 'app',
    support: () => support,
    current: async () => device,
    permit: async () => 'granted',
    subscribe: async () => {
      device = THIS_DEVICE
      return { device, json: { endpoint: 'https://push.example.com/fake', keys: { p256dh: 'fake', auth: 'fake' } } }
    },
    unsubscribe: async () => void (device = null),
  })
}

const TELEGRAM_STARTED: TelegramPendingView = { bot: 'example_keel_bot', link: 'https://t.me/example_keel_bot?start=K7Q2abcd', chat: null, pressed: false }

/**
 * A Telegram bot being connected as `?telegram=` says (BTN-2034): `start` — the token taken, "Start" not pressed yet;
 * `linked` — the chat known; `pressed` — the test button came back too.
 */
function fakeTelegram(param: string | null): TelegramPendingView | null {
  if (param === 'start') return TELEGRAM_STARTED
  if (param === 'linked') return { ...TELEGRAM_STARTED, chat: 'John Doe' }
  if (param === 'pressed') return { ...TELEGRAM_STARTED, chat: 'John Doe', pressed: true }
  return null
}

/** `?notify=empty` — no channels, the block's empty state. */
export function fakeNotify(param: string | null, push: string | null = null, telegram: string | null = null): { settings: NotifySettings; view: NotifyView } {
  fakeBrowser(push)
  const empty = param === 'empty'
  const settings = empty ? { ...FAKE_NOTIFICATIONS, channels: [] } : FAKE_NOTIFICATIONS
  return {
    settings,
    view: {
      kinds: ['webpush', 'telegram', 'ntfy', 'discord', 'slack', 'webhook'],
      telegram: fakeTelegram(telegram),
      health: {
        [PUSH_CHANNEL]: { state: 'ok', error: null, at: '2026-12-08T08:00:00.000Z' },
        'c0ffee00-0000-4000-8000-000000000003': { state: 'failing', error: notice('notify.hookFailed', { kind: 'ntfy', reason: 'HTTP 401: unauthorized' }), at: '2026-12-08T08:00:00.000Z' },
      },
      closed: [],
      push: empty ? {} : { [PUSH_CHANNEL]: { key: PUSH_KEY, devices: push === null ? FAKE_DEVICES : push === 'app' ? [{ ...FAKE_DEVICES[0]!, browser: 'Even Keel app' }, ...FAKE_DEVICES.slice(1)] : FAKE_DEVICES.slice(1) } },
    },
  }
}

const withView = (state: EvenKeelState, change: Partial<NotifyView>): EvenKeelState => ({
  ...state,
  notify: { kinds: state.notify?.kinds ?? [], health: state.notify?.health ?? {}, closed: state.notify?.closed ?? [], push: state.notify?.push ?? {}, telegram: state.notify?.telegram ?? null, ...change },
})

/** `notify/push/key` in `dev:fake`: the channel, made on the first call as the service does. */
export function fakeNotifyQuery(state: EvenKeelState, name: string): { state: EvenKeelState; result: unknown; refusal?: undefined } | null {
  if (name !== 'notify/push/key') return null
  const settings = state.config.shared.notifications ?? FAKE_NOTIFICATIONS
  const made = settings.channels.some((each) => each.kind === 'webpush')
  const channels = made ? settings.channels : [{ id: PUSH_CHANNEL, kind: 'webpush', name: 'Браузер и телефон', address: '', events: [...DEFAULT_CHANNEL_EVENTS] }, ...settings.channels]
  const next = { ...state, config: { ...state.config, shared: { ...state.config.shared, notifications: { ...settings, channels } } } }
  const push = state.notify?.push[PUSH_CHANNEL] ?? { key: PUSH_KEY, devices: [] }
  return { state: withView(next, { push: { ...state.notify?.push, [PUSH_CHANNEL]: push } }), result: { channel: PUSH_CHANNEL, key: push.key } }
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
  const devices = (change: (list: PushDeviceView[]) => PushDeviceView[]) => {
    const push = state.notify?.push[PUSH_CHANNEL] ?? { key: PUSH_KEY, devices: [] }
    return withView(state, { push: { ...state.notify?.push, [PUSH_CHANNEL]: { ...push, devices: change(push.devices) } } })
  }
  // The fake bot's chat presses "Start" and the test button at once.
  if (name === 'notify/telegram/start') return withView(state, { telegram: { ...TELEGRAM_STARTED, chat: 'John Doe', pressed: true } })
  if (name === 'notify/telegram/cancel') return withView(state, { telegram: null })
  if (name === 'notify/telegram/connect') {
    const id = `c0ffee00-0000-4000-8000-${String(settings.channels.length + 10).padStart(12, '0')}`
    const made = { id, kind: 'telegram', name: 'Telegram', address: '@example_keel_bot', events: [...DEFAULT_CHANNEL_EVENTS] }
    return withView(withSettings({ ...settings, channels: [...settings.channels, made] }), { telegram: null })
  }
  // A one-way channel: its test message always goes through, except to a webhook at example.com, which refuses it.
  if (name === 'notify/oneway/add') {
    const kind = String(body.kind)
    if (kind === 'webhook' && String(body.url).includes('example.com')) throw fail('notify.hookFailed', { kind, reason: 'HTTP 404: Not Found' })
    const id = `c0ffee00-0000-4000-8000-${String(settings.channels.length + 10).padStart(12, '0')}`
    const address = kind === 'ntfy' ? `ntfy.sh/${String(body.topic)}` : kind === 'webhook' ? new URL(String(body.url)).host : ''
    const made = { id, kind, name: kind === 'webhook' ? 'Вебхук' : kind === 'ntfy' ? 'ntfy' : kind[0]!.toUpperCase() + kind.slice(1), address, events: [...DEFAULT_CHANNEL_EVENTS] }
    return withView(withSettings({ ...settings, channels: [...settings.channels, made] }), { health: { ...state.notify?.health, [id]: { state: 'ok', error: null, at: new Date().toISOString() } } })
  }
  if (name === 'notify/events') return channels((each) => ({ ...each, events: body.events as NotifyEventKind[] }))
  if (name === 'notify/channel/rename') return channels((each) => ({ ...each, name: String(body.name) }))
  if (name === 'notify/channel/remove') return channels(() => null)
  if (name === 'notify/quiet') return withSettings({ ...settings, quiet: body.quiet as QuietHours })
  if (name === 'notify/preview') return withSettings({ ...settings, preview: body.preview as NotifySettings['preview'] })
  if (name === 'notify/resets') return withSettings({ ...settings, resetDays: Number(body.days) })
  if (name === 'notify/push/add') return devices((list) => [FAKE_DEVICES[0]!, ...list.filter((each) => each.id !== THIS_DEVICE)])
  if (name === 'notify/push/remove') return devices((list) => list.filter((each) => each.id !== body.device))
  if (name === 'notify/project') {
    const project = String(body.project)
    return { ...state, config: { ...config, projects: { ...config.projects, [project]: { ...config.projects[project]!, notify: body.on as boolean } } } }
  }
  if (name === 'notify/channel/test') {
    return withView(state, { health: { ...state.notify?.health, [channel]: { state: 'ok', error: null, at: new Date().toISOString() } } })
  }
  return state
}
