import type { ComponentType, ReactNode } from 'react'
import type { NotifyChannel, PushChannelView } from '../../../src/notify/model.js'
import { BellIcon } from '../ui/icons.js'
import { ONEWAY_VIEWS } from './NotifyOneway.js'
import { WEB_PUSH_VIEW } from './NotifyPush.js'
import { TELEGRAM_VIEW } from './NotifyTelegram.js'

/**
 * What the page knows of a kind of notification channel (BTN-123): its tile in "New channel" and the form that creates
 * one. Each channel's task adds its kind here and to the server's `channelKinds`; a tile shows only when the
 * service sends through the kind too (`state.notify.kinds`).
 */
export interface ChannelKindView {
  kind: string
  icon: ReactNode
  title: () => string
  hint: () => string
  /** One channel of the kind at most: its tile leaves "New channel" once it is there. */
  single?: boolean
  /** The steps of creating a channel of the kind, in the "New channel" dialog; it closes the dialog when done. */
  Create: ComponentType<{ onClose: () => void }>
  /** The kind's own part of its card's body, in place of the address. */
  Card?: ComponentType<{ channel: NotifyChannel; push: PushChannelView | undefined }>
}

export const CHANNEL_VIEWS: readonly ChannelKindView[] = [WEB_PUSH_VIEW, TELEGRAM_VIEW, ...ONEWAY_VIEWS]

export const channelView = (kind: string): ChannelKindView | undefined => CHANNEL_VIEWS.find((each) => each.kind === kind)

export const channelIcon = (kind: string): ReactNode => channelView(kind)?.icon ?? <BellIcon />
