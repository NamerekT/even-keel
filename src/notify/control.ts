import { fail } from '../notice/notice.js'
import type { ActionOutcome } from './actions.js'
import { isNotifyEventKind, NOTIFY_PREVIEWS, type NotifyEventKind, type NotifyPreview, type NotifySettings, type QuietHours } from './model.js'
import type { OnewayInput } from './oneway/fields.js'
import { isTimeZone } from './settings.js'
import type { TelegramChannels } from './telegram/channels.js'
import { type AppPushes } from './webpush/app.js'
import { deviceIdOf, type PushDevices, type PushSubscriptionJson } from './webpush/devices.js'

/** What the page's "Notifications" group does (BTN-123): every change is written at once, no form and no save bar. */
export interface NotifyControl {
  /** The channel's column of the "What and where" table. */
  events(channel: string, events: NotifyEventKind[]): void
  quiet(quiet: QuietHours): void
  preview(preview: NotifyPreview): void
  /** How many days before its end a limit reset is told of. */
  resets(days: number): void
  rename(channel: string, name: string): void
  /** The channel goes with its secrets and its lamp. */
  remove(channel: string): void
  /** "Check": a test message; throws why it was not delivered. */
  test(channel: string): Promise<void>
  /** An action a notification offered, by the choice a channel sent back; `via` — the channel's name for the log. */
  act(id: string, choice: string, via: string): Promise<void>
  /** The project's "Send". */
  project(project: string, on: boolean): void
  /** The key a browser subscribes with; the first call makes the Web Push channel and its keys (BTN-2033). */
  pushKey(): { channel: string; key: string }
  /** A browser turned Web Push on from its own page. */
  pushAdd(subscription: PushSubscriptionJson, userAgent: string | undefined): void
  /** "Turn off here" or "Remove" of a browser. */
  pushRemove(device: string): void
  /** The event stream of a desktop app's page opened (BTN-2363): its pushes go there; returns the stream's closing. */
  appOpened(app: string, write: (frame: string) => void): () => void
  /** The service worker of the browser subscribed as `endpoint`: its notification of `tag` is swiped away or tapped (BTN-2157). */
  pushDismissed(tag: string, endpoint: string): void
  /** Connecting a Telegram bot (BTN-2034): the token, "Connect" once its chat pressed "Start", or the dialog closed. */
  telegramStart(token: string): Promise<void>
  telegramConnect(): void
  telegramCancel(): void
  /** "New channel" of ntfy, Discord, Slack or a webhook (BTN-2035): made only once its test message went through. */
  onewayAdd(kind: string, input: OnewayInput): Promise<void>
}

export interface NotifyControlDeps {
  settings: () => NotifySettings
  save: (settings: NotifySettings) => void
  saveProject: (project: string, on: boolean) => void
  test: (channel: string) => Promise<void>
  perform: (id: string, choice: string, via: string) => Promise<ActionOutcome>
  /** The channel removed: its secrets and lamp go too. */
  forget: (channel: string) => void
  push: Pick<PushDevices, 'key' | 'add' | 'remove'>
  apps: Pick<AppPushes, 'join'>
  telegram: Pick<TelegramChannels, 'start' | 'connect' | 'cancel'>
  oneway: (kind: string, input: OnewayInput) => Promise<string>
  /** The notifier's `dismissed`. */
  dismissed: (tag: string, device: string) => void
  log: (line: string) => void
}

export function notifyControl(deps: NotifyControlDeps): NotifyControl {
  const withChannel = (id: string, change: (channel: NotifySettings['channels'][number]) => NotifySettings['channels'][number]) => {
    const settings = deps.settings()
    if (!settings.channels.some((channel) => channel.id === id)) throw fail('notify.unknownChannel', { id })
    deps.save({ ...settings, channels: settings.channels.map((channel) => (channel.id === id ? change(channel) : channel)) })
  }
  return {
    events(channel, events) {
      const kinds = events.filter(isNotifyEventKind)
      withChannel(channel, (each) => ({ ...each, events: [...new Set(kinds)] }))
      deps.log(`page: the events of the notification channel ${channel} are written to the config`)
    },
    quiet(quiet) {
      if (quiet.zone !== null && !isTimeZone(quiet.zone)) throw fail('notify.zone', { zone: quiet.zone })
      deps.save({ ...deps.settings(), quiet })
      deps.log('page: the quiet hours are written to the config')
    },
    preview(preview) {
      if (!NOTIFY_PREVIEWS.includes(preview)) throw fail('request.required', { field: 'preview' })
      deps.save({ ...deps.settings(), preview })
      deps.log(`page: notifications say ${preview}`)
    },
    resets(resetDays) {
      deps.save({ ...deps.settings(), resetDays })
      deps.log(`page: a limit reset is told of ${resetDays} days before its end`)
    },
    rename(channel, name) {
      withChannel(channel, (each) => ({ ...each, name: name.trim() }))
      deps.log(`page: the notification channel ${channel} is renamed`)
    },
    remove(channel) {
      const settings = deps.settings()
      if (!settings.channels.some((each) => each.id === channel)) throw fail('notify.unknownChannel', { id: channel })
      deps.save({ ...settings, channels: settings.channels.filter((each) => each.id !== channel) })
      deps.forget(channel)
      deps.log(`page: the notification channel ${channel} is removed`)
    },
    test: (channel) => deps.test(channel),
    async act(id, choice, via) {
      const outcome = await deps.perform(id, choice, via)
      if (outcome === 'unknown') throw fail('notify.actionUnknown', {})
      if (outcome === 'closed') throw fail('notify.actionClosed', {})
    },
    project(project, on) {
      deps.saveProject(project, on)
      deps.log(`page: notifications of ${project} are ${on ? 'on' : 'off'}`)
    },
    pushKey: () => deps.push.key(),
    pushAdd(subscription, userAgent) {
      deps.push.add(subscription, userAgent)
      deps.log('page: a browser turned Web Push notifications on')
    },
    pushRemove(device) {
      deps.push.remove(device)
      deps.log(`page: the browser ${device} gets no more Web Push notifications`)
    },
    appOpened: (app, write) => deps.apps.join(app, write),
    pushDismissed: (tag, endpoint) => deps.dismissed(tag, deviceIdOf(endpoint)),
    async telegramStart(token) {
      await deps.telegram.start(token)
      deps.log('page: a Telegram bot is being connected')
    },
    telegramConnect() {
      deps.telegram.connect()
      deps.log('page: a Telegram channel is connected')
    },
    telegramCancel: () => deps.telegram.cancel(),
    async onewayAdd(kind, input) {
      const id = await deps.oneway(kind, input)
      deps.log(`page: a notification channel ${id} of the kind ${kind} is added`)
    },
  }
}
