/**
 * What the desktop app (`desktop/`, BTN-2363) gives the hub's page as `window.evenKeelApp`. The page comes from the hub
 * and is as new as the hub, the app updates apart from it, so the page asks `can` before it uses anything: what is not
 * there works as in a browser. A name in `can` keeps its meaning for good; a changed one gets a new name.
 */
export type AppAbility = 'notify'

export interface AppNotification {
  title: string
  body: string
  /** The hub's page a click opens. */
  path: string
  /** Stays on the screen until the person deals with it. */
  urgent: boolean
  buttons: { action: string; title: string }[]
  /** A new one of the same tag replaces the one shown; `null` — nothing to replace. */
  tag: string | null
  at: string
  /** Comes without a sound, in place of a closed event's one. */
  silent: boolean
  /** The app keeps it and gives it back with the answer. */
  act: { id: string; via: string } | null
}

/** What the person did with a notification: a click, a button (`action`), or swiped it away. */
export interface AppAnswer {
  kind: 'open' | 'action' | 'dismiss'
  action: string | null
  notification: AppNotification
}

export interface EvenKeelApp {
  readonly version: string
  readonly can: readonly AppAbility[]
  /** This app as a device of the "Browser and phone" channel: `id` is what the hub makes of `endpoint` (`deviceIdOf`). */
  readonly device: { endpoint: string; id: string }
  /** Shows it, unless a window of the app is in front: there the page's own toast says the same. */
  notify(notification: AppNotification): void
  /** Takes the notifications of these tags, and every silent one, off the screen. */
  clear(tags: readonly string[]): void
  onAnswer(listener: (answer: AppAnswer) => void): void
}

declare global {
  interface Window {
    evenKeelApp?: EvenKeelApp
  }
}
