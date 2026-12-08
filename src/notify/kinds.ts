import type { NotifyChannel } from './model.js'
import type { NotifyMessage } from './texts.js'

/**
 * A kind of channel (Telegram, Web Push, ntfy…): each comes with its own task and adds itself to `CHANNEL_KINDS`. Its
 * secret is what `notify.secrets` keeps for the channel, in the kind's own shape.
 */
export interface ChannelKind {
  /** Sends one message; throws a `NoticeError` that says why it was not delivered. */
  send(channel: NotifyChannel, secret: unknown, message: NotifyMessage): Promise<void>
}

export type ChannelKinds = Readonly<Record<string, ChannelKind>>

/** The kinds this version sends through: none yet, the channels' tasks add them. */
export const CHANNEL_KINDS: ChannelKinds = {}
