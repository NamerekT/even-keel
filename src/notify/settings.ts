import { MOST_RESET_DAYS } from '../limits/resets.js'
import { fail } from '../notice/notice.js'
import { DEFAULT_NOTIFY, DEFAULT_QUIET, isNotifyEventKind, NOTIFY_PREVIEWS, type NotifyChannel, type NotifyPreview, type NotifySettings, type QuietHours } from './model.js'

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const wrong = (field: string) => fail('config.notifications', { field })

/** Whether the runtime knows the IANA zone; the page reaches here too, so only `Intl`. */
export function isTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone })
    return true
  } catch {
    return false
  }
}

function channelOf(value: unknown, index: number): NotifyChannel {
  const field = `channels[${index}]`
  if (!isObject(value)) throw wrong(field)
  const { id, kind, name, address, events } = value
  if (typeof id !== 'string' || id.trim() === '') throw wrong(`${field}.id`)
  if (typeof kind !== 'string' || kind.trim() === '') throw wrong(`${field}.kind`)
  if (typeof name !== 'string') throw wrong(`${field}.name`)
  if (address !== undefined && typeof address !== 'string') throw wrong(`${field}.address`)
  if (!Array.isArray(events)) throw wrong(`${field}.events`)
  // An event a later version dropped is let go, not an error: the config of an older version stays readable.
  const known = events.filter(isNotifyEventKind)
  return { id: id.trim(), kind: kind.trim(), name: name.trim(), address: typeof address === 'string' ? address.trim() : '', events: [...new Set(known)] }
}

function quietOf(value: unknown): QuietHours {
  if (value === undefined) return { ...DEFAULT_QUIET }
  if (!isObject(value)) throw wrong('quiet')
  const quiet = { ...DEFAULT_QUIET, ...value }
  if (typeof quiet.on !== 'boolean') throw wrong('quiet.on')
  if (typeof quiet.urgent !== 'boolean') throw wrong('quiet.urgent')
  for (const key of ['from', 'to'] as const) if (typeof quiet[key] !== 'string' || !TIME.test(quiet[key])) throw wrong(`quiet.${key}`)
  if (quiet.zone !== null && (typeof quiet.zone !== 'string' || !isTimeZone(quiet.zone))) throw wrong('quiet.zone')
  return { on: quiet.on, from: quiet.from, to: quiet.to, zone: quiet.zone, urgent: quiet.urgent }
}

/** Whether it is a number of days `notifications.resetDays` takes; the page's field checks by it too. */
export const isResetDays = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 1 && (value as number) <= MOST_RESET_DAYS

/** The `notifications` key checked, the defaults filled in; throws `config.notifications` naming the wrong field. */
export function notifySettingsOf(value: unknown): NotifySettings {
  if (value === null || value === undefined) return structuredClone(DEFAULT_NOTIFY) as NotifySettings
  if (!isObject(value)) throw wrong('notifications')
  const channels = value.channels ?? []
  if (!Array.isArray(channels)) throw wrong('channels')
  const parsed = channels.map(channelOf)
  const twice = parsed.find((channel, index) => parsed.findIndex((other) => other.id === channel.id) !== index)
  if (twice !== undefined) throw wrong(`channels.${twice.id}`)
  const preview = value.preview ?? DEFAULT_NOTIFY.preview
  if (!(NOTIFY_PREVIEWS as readonly unknown[]).includes(preview)) throw wrong('preview')
  const resetDays = value.resetDays ?? DEFAULT_NOTIFY.resetDays
  if (!isResetDays(resetDays)) throw wrong('resetDays')
  return { channels: parsed, quiet: quietOf(value.quiet), preview: preview as NotifyPreview, resetDays }
}
