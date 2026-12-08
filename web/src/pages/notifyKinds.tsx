import type { ComponentType, ReactNode } from 'react'
import { BellIcon } from '../ui/icons.js'

/**
 * What the page knows of a kind of notification channel (BTN-123): its tile in "New channel" and the form that creates
 * one. Each channel's task adds its kind here and to the server's `CHANNEL_KINDS`; a tile shows only when the
 * service sends through the kind too (`state.notify.kinds`).
 */
export interface ChannelKindView {
  kind: string
  icon: ReactNode
  title: () => string
  hint: () => string
  /** The steps of creating a channel of the kind, in the "New channel" dialog; it closes the dialog when done. */
  Create: ComponentType<{ onClose: () => void }>
}

/** None yet: the channels' tasks add them. */
export const CHANNEL_VIEWS: readonly ChannelKindView[] = []

export const channelIcon = (kind: string): ReactNode => CHANNEL_VIEWS.find((each) => each.kind === kind)?.icon ?? <BellIcon />
