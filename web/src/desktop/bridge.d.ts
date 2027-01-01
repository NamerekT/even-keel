import type { PageOf } from '../../../src/browser/page-shape.js'
import type { Box, PickedPlace } from '../../../src/browser/place.js'
import type { SignOut, SiteRow } from '../../../src/browser/site-book.js'
import type { TabInput } from '../../../src/browser/tab-input.js'

/**
 * What the desktop app (`desktop/`, BTN-2363) gives the hub's page as `window.evenKeelApp`. The page comes from the hub
 * and is as new as the hub, the app updates apart from it, so the page asks `can` before it uses anything: what is not
 * there works as in a browser. A name in `can` keeps its meaning for good; a changed one gets a new name.
 *
 * The app is built with what this file imports and without the service's packages: nothing here may lead to `src/notice/`.
 */
export type AppAbility = 'notify' | 'tabs' | 'agentTabs' | 'theme' | 'downloads' | 'tabKeys' | 'sites' | 'passkeys' | 'fileDrag'

/** Where the person's downloads go on the app's computer (`docs/desktop/tabs.md`). */
export interface AppDownloadsState {
  /** The folder chosen, or the system's Downloads: a path of the app's computer. */
  folder: string
  /** `folder` is the system's own Downloads. */
  system: boolean
  /** The chosen folder is gone, so files go to the system's Downloads. */
  missing: boolean
  /** The person has downloaded a file and has not said yet where the next ones go. */
  ask: boolean
  /** Ids of the listed files that lie in a folder of this computer: a press shows them. */
  here: readonly string[]
}

/** A file saved or not: one of a link of the page (`page`), or one of a tab of the app, told only when it needs words. */
export interface AppDownloadNews {
  id: string
  name: string
  from: 'page' | 'tab'
  /** `stayed` — it could not be moved to the folder just chosen. */
  what: 'saved' | 'failed' | 'stayed'
  /** The chosen folder was gone: the file is in the system's Downloads. */
  missing: boolean
}

/** The person's downloads in the app: one folder on its computer, whatever the hub. */
export interface AppDownloads {
  /** Tells the state at once and at every change. */
  onState(listener: (state: AppDownloadsState) => void): void
  onNews(listener: (news: AppDownloadNews) => void): void
  /** The system's folder dialog; the files that waited for an answer move to the folder picked. */
  choose(): void
  /** The person leaves the folder as it is: they are not asked again. */
  stay(): void
  /** Shows a file of `here` or of a news in its folder; `false` — it is not there any more. */
  show(id: string): Promise<boolean>
  /**
   * With the ability `fileDrag`, called in place of the page's own drag while the mouse is down: the system's drag of a
   * file of `here`, which copies it wherever it is dropped. One not there any more starts nothing.
   */
  drag?(id: string): void
}

/** The window of a passkey a site opens by itself in the app's tabs, a setting of the app's computer (`docs/desktop/tabs.md`). */
export interface AppPasskeys {
  /** Whether it is held back. */
  held(): Promise<boolean>
  /** Answers with how it is now. A page already open goes by it once loaded anew. */
  hold(on: boolean): Promise<boolean>
}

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

/** A session's tab in the desktop app, a native view the page leaves room for (`docs/desktop/tabs.md`). `id` — as `agentTabId` makes it. */
export interface AppTab {
  id: string
  /** The project's GUID: its sign-ins are apart from another project's. */
  project: string
  /** For an app from before BTN-2473, which made a tab of its own here; empty now. */
  url: string
}

/**
 * What of the page lies over the tab on view. `null` — nothing: the tab is on top and has the mouse itself. Otherwise the
 * page is on top and the tab is seen through a hole in it; `boxes` — what the page keeps the mouse for, the rest of the
 * tab's place is the tab's; no `boxes` — all of it is the page's.
 */
export type AppTabCover = { boxes: Box[] | null } | null

/** A mark drawn inside the tab's page. */
export interface AppTabMark {
  id: string
  n: number
  active: boolean
}

/** The notices (`src/notice/en.ts`) an app's tab tells of. */
export type AppTabNotice =
  | { code: 'browser.badAddress' | 'browser.addressClosed' | 'browser.addressFailed'; params: { address: string } }
  | { code: 'browser.popupFull'; params: { limit: number } }

export type AppTabNews =
  /** Whole, at every change; `size` — of the tab in its own pixels. */
  | { kind: 'page'; page: PageOf<AppTabNotice>; size: { width: number; height: number } }
  | { kind: 'place'; picked: PickedPlace; jpeg: Uint8Array<ArrayBuffer> }
  /** The tab is no more: its page closed it, or it crashed. */
  | { kind: 'gone'; why: 'closed' | 'crashed' }
  /** The keyboard goes to the tab, or no longer. */
  | { kind: 'keys'; on: boolean }
  /** Shift+Escape: the keyboard comes back to the page. */
  | { kind: 'leave' }
  /** A key of `AppTabs.keys` was pressed in the site; the keyboard is the page's again. */
  | { kind: 'pick'; mode: 'element' | 'area' }
  /** The CSS cursor of the tab's page, for the hole in ours. */
  | { kind: 'cursor'; cursor: string }
  /** The mouse stands on a mark (`null` — no longer), or pressed it. */
  | { kind: 'mark'; id: string | null; pressed: boolean }

export interface AppPickKeys {
  element: string
  area: string
}

/** Every box is in the CSS pixels of the hub's page. */
export interface AppTabs {
  /** Tells the tab's state at once; `gone` when there is none. */
  open(tab: AppTab): void
  input(id: string, input: TabInput): void
  /** Where the tab stands; `null` — it is not on view, and lives on. */
  place(id: string, box: Box | null): void
  cover(cover: AppTabCover): void
  /** `under` — the frame of what is pointed at, in the tab's own pixels. */
  draw(id: string, marks: readonly AppTabMark[], under: Box | null): void
  close(id: string): void
  /** With the ability `tabKeys`: the combinations (`Alt+E`) the site does not get, each pointing at a place. */
  keys?(id: string, keys: AppPickKeys): void
  /** With the ability `sites`: the sites of the app's browser for the project that keep something (BTN-2704). */
  sites(project: string): Promise<SiteRow[]>
  /** The page has asked the person; the tabs of the signed-out sites load anew. */
  signOutSites(project: string, what: SignOut): Promise<void>
  onNews(listener: (id: string, news: AppTabNews) => void): void
}

/** The tabs of the sessions that stand in the app (`docs/browser/app.md`): each is a tab of `AppTabs` too, by the id `agentTabId` gives. */
export interface AgentTabs {
  /** This run of the app, as the hub knows it: "Open here" names it. */
  readonly id: string
  /** The chats open on this page now, as `chatKey`. */
  chats(chats: readonly string[]): void
  /** Hears the ids of the tabs, now and at every change. */
  onList(listener: (ids: readonly string[]) => void): void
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
  /** With the ability `tabs`. */
  readonly tabs?: AppTabs
  /** With the ability `agentTabs`. */
  readonly agentTabs?: AgentTabs
  /** With the ability `theme`: the person's choice of the page's theme, which the app's own tabs take too (BTN-2441). */
  theme?(choice: 'system' | 'light' | 'dark'): void
  /** With the ability `downloads`. */
  readonly downloads?: AppDownloads
  /** With the ability `passkeys`. */
  readonly passkeys?: AppPasskeys
}

declare global {
  interface Window {
    evenKeelApp?: EvenKeelApp
  }
}
