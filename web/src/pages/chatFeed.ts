import { createContext, type RefObject } from 'react'

/** What the window's foot may ask of its feed: the scroll box itself, and to bring a place of it into view (`useFeedPin`). */
export interface ChatFeedAccess {
  list: RefObject<HTMLElement | null>
  reveal: (rect: () => DOMRect | null) => void
  /** Loads the part of the chat above the feed down to the moment `at` (BTN-1920). */
  reach?: (at: string) => Promise<void>
}

/** The feed over the composer, for the reply blocks (BTN-2218); `null` — a composer with no feed, as in a test. */
export const ChatFeed = createContext<ChatFeedAccess | null>(null)
