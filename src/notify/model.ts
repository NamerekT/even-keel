/**
 * Notifications to outside channels (BTN-123, `docs/notify.md`): the events, the settings and what the page shows of
 * the channels. Only types and data here: the page imports it.
 */
import { RESET_DAYS } from '../limits/resets.js'
import type { Notice } from '../notice/notice.js'

/** The groups of the "What and where" table, in its order. */
export const NOTIFY_GROUPS = ['need', 'important', 'info'] as const
export type NotifyGroup = (typeof NOTIFY_GROUPS)[number]

/**
 * The events, a row of the table each, in its order. `action` — the event has an action a channel may offer right
 * in the notification (answer the question, switch the account).
 */
export const NOTIFY_EVENTS = {
  ask: { group: 'need', action: true },
  push: { group: 'need', action: false },
  chainHeld: { group: 'need', action: false },
  chainAtStop: { group: 'need', action: false },
  limitSwitch: { group: 'need', action: true },
  limitWait: { group: 'need', action: false },
  red: { group: 'important', action: false },
  fixRed: { group: 'important', action: false },
  signInEnds: { group: 'important', action: false },
  resetEnds: { group: 'important', action: false },
  report: { group: 'info', action: false },
  queueEmpty: { group: 'info', action: false },
  update: { group: 'info', action: false },
} as const satisfies Record<string, { group: NotifyGroup; action: boolean }>

export type NotifyEventKind = keyof typeof NOTIFY_EVENTS
export const NOTIFY_EVENT_KINDS = Object.keys(NOTIFY_EVENTS) as NotifyEventKind[]

export const isNotifyEventKind = (value: unknown): value is NotifyEventKind => typeof value === 'string' && Object.hasOwn(NOTIFY_EVENTS, value)

/** What a new channel gets: "You are needed" and "Important". */
export const DEFAULT_CHANNEL_EVENTS: readonly NotifyEventKind[] = NOTIFY_EVENT_KINDS.filter((kind) => NOTIFY_EVENTS[kind].group !== 'info')

/** How much a notification says, for the lock screen. */
export const NOTIFY_PREVIEWS = ['full', 'event', 'none'] as const
export type NotifyPreview = (typeof NOTIFY_PREVIEWS)[number]

/**
 * A channel as the settings keep it. Its secrets (a bot's token, a webhook's address) are not here but in the state
 * database (`notify.secrets`), as a tracker profile's are: `address` is only what the card shows of where it goes.
 */
export interface NotifyChannel {
  /** A GUID, never changed. */
  id: string
  /** The channel's kind (`telegram`, `webpush`, `ntfy`…); a kind this version does not know is kept and sends nothing. */
  kind: string
  name: string
  /** What the card shows under the name: a bot's name, a topic's address; `''` — nothing. */
  address: string
  /** The events the channel gets: its column of the table. */
  events: NotifyEventKind[]
}

/**
 * Quiet hours: about the person, not a device, so one time zone kept with them, the one of the browser they were set
 * in; the server's own zone is never used (it is often UTC). `from` and `to` — `HH:MM`, `to` may be past midnight.
 */
export interface QuietHours {
  on: boolean
  from: string
  to: string
  /** An IANA zone; `null` — none set yet: quiet hours are off until the page sets one. */
  zone: string | null
  /** "You are needed" comes at night too. */
  urgent: boolean
}

export interface NotifySettings {
  channels: NotifyChannel[]
  quiet: QuietHours
  preview: NotifyPreview
  /** How many days before its end a limit reset is told of, 1 to `MOST_RESET_DAYS` (BTN-981); the page marks it blue by the same. */
  resetDays: number
}

export const DEFAULT_QUIET: Readonly<QuietHours> = Object.freeze({ on: false, from: '23:00', to: '08:00', zone: null, urgent: false })

export const DEFAULT_NOTIFY: Readonly<NotifySettings> = Object.freeze({ channels: [], quiet: DEFAULT_QUIET, preview: 'full', resetDays: RESET_DAYS })

/** How a channel answered its last message or "Check": the card's lamp. */
export interface ChannelHealth {
  state: 'unchecked' | 'ok' | 'failing'
  /** Why it is failing, for the tip. */
  error: Notice | null
  at: string | null
}

/**
 * A browser a Web Push channel sends to (BTN-2033). `id` — the first 22 characters of the base64url SHA-256 of its
 * subscription's endpoint: the page finds "this browser" by it, the endpoint itself never leaves the server.
 */
export interface PushDeviceView {
  id: string
  /** `Chrome`, `Edge`, `Safari`…; `Browser` — not known. */
  browser: string
  /** `Windows`, `Android`, `iPhone`…; `''` — not known. */
  system: string
  /** When it was turned on. */
  at: string
}

/** A Web Push channel as the page sees it: the key a browser subscribes with and the browsers it sends to. */
export interface PushChannelView {
  key: string
  devices: PushDeviceView[]
}

/**
 * A Telegram channel being connected (BTN-2034): the bot the token named, the link whose "Start" binds a chat, the
 * chat bound (`null` — "Start" not pressed yet) and whether the test message's button came back.
 */
export interface TelegramPendingView {
  bot: string
  link: string
  chat: string | null
  pressed: boolean
}

/** What the page gets of the notifications: the kinds this version sends through, and each channel's health. */
export interface NotifyView {
  kinds: string[]
  health: Record<string, ChannelHealth>
  /** The tags (`eventTag`) of the events closed within a day (BTN-2157): the page takes their notifications off the shade. */
  closed: string[]
  /** The Web Push channels by id. */
  push: Record<string, PushChannelView>
  /** The Telegram channel being connected; `null` — none. */
  telegram: TelegramPendingView | null
}
