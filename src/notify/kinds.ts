import type { Language } from '../language.js'
import type { NotifyChannel } from './model.js'
import type { NotifyMessage } from './texts.js'
import { onewayKinds } from './oneway/kind.js'
import { webPushKind } from './webpush/kind.js'

/**
 * A kind of channel (Telegram, Web Push, ntfy…): each comes with its own task and adds itself to `channelKinds`. Its
 * secret is what `notify.secrets` keeps for the channel, in the kind's own shape.
 */
export interface ChannelKind {
  /** Sends one message; throws a `NoticeError` that says why it was not delivered. */
  send(channel: NotifyChannel, secret: unknown, message: NotifyMessage): Promise<void>
}

export type ChannelKinds = Readonly<Record<string, ChannelKind>>

export interface ChannelKindDeps {
  language: () => Language
  /** The push service said these browsers unsubscribed: they leave the channel's secret. */
  dropDevices: (channel: string, devices: string[]) => void
  /** Telegram's kind comes made: its bots also poll, so it lives in `TelegramChannels`. */
  telegram: ChannelKind
  /** The page's outside address a one-way channel's link starts with; `null` — none known. */
  origin: () => string | null
}

/** The kinds this version sends through. */
export const channelKinds = (deps: ChannelKindDeps): ChannelKinds => ({
  webpush: webPushKind(deps),
  telegram: deps.telegram,
  ...onewayKinds(deps),
})
