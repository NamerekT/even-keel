import { fail } from '../notice/notice.js'
import type { ActionOutcome } from './actions.js'
import { isNotifyEventKind, NOTIFY_PREVIEWS, type NotifyEventKind, type NotifyPreview, type NotifySettings, type QuietHours } from './model.js'
import { isTimeZone } from './settings.js'

/** What the page's "Notifications" group does (BTN-123): every change is written at once, no form and no save bar. */
export interface NotifyControl {
  /** The channel's column of the "What and where" table. */
  events(channel: string, events: NotifyEventKind[]): void
  quiet(quiet: QuietHours): void
  preview(preview: NotifyPreview): void
  rename(channel: string, name: string): void
  /** The channel goes with its secrets and its lamp. */
  remove(channel: string): void
  /** "Check": a test message; throws why it was not delivered. */
  test(channel: string): Promise<void>
  /** An action a notification offered, by the choice a channel sent back; `via` — the channel's name for the log. */
  act(id: string, choice: string, via: string): Promise<void>
  /** The project's "Send". */
  project(project: string, on: boolean): void
}

export interface NotifyControlDeps {
  settings: () => NotifySettings
  save: (settings: NotifySettings) => void
  saveProject: (project: string, on: boolean) => void
  test: (channel: string) => Promise<void>
  perform: (id: string, choice: string, via: string) => Promise<ActionOutcome>
  /** The channel removed: its secrets and lamp go too. */
  forget: (channel: string) => void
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
  }
}
