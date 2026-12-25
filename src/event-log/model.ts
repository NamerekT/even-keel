import type { Notice } from '../notice/notice.js'

/** Information — launches, stops, settings; a warning — what waits for a person; an error — what holds a chain. */
export type EventLevel = 'info' | 'warning' | 'error'

/** Where "Open" of an entry leads; `null` — nowhere but the log. Only types here: the page imports it. */
export type EventPlace =
  | { view: 'project'; project: string }
  | { view: 'ci'; project: string }
  | { view: 'backlog'; project: string }
  | { view: 'task'; project: string; task: string }
  | { view: 'ask'; project: string | null; task: string }
  /** A project chat's window over its project (BTN-2056): `chat` is its id. */
  | { view: 'chat'; project: string; chat: string }
  | { view: 'settings'; project: string | null }
  /** The Tracker tab of the project's settings, where the copy to another tracker is (BTN-1193). */
  /** `transfer` — a transfer's report to open there (BTN-1291). */
  | { view: 'tracker'; project: string; transfer?: string }
  | { view: 'packages'; project: string }
  | { view: 'accounts' }
  /** The window of reports over the first one's project (BTN-2430): `reports` — their ids, one a project. */
  | { view: 'report'; project: string; reports: string[] }
  /** The page of a machine elsewhere (BTN-1609). */
  | { view: 'machine'; machine: string }

/** An entry of the event log (BTN-350): written by the service, also while no page is open. */
export interface EventEntry {
  /** A number one above the last entry's, as a string: the state's keyed part names entries by it. */
  id: string
  at: string
  level: EventLevel
  notice: Notice
  place: EventPlace | null
}

export type EventDraft = Omit<EventEntry, 'id' | 'at'>
