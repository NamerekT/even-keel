import type { Notice } from '../notice/notice.js'
import type { TemplateHit } from './templates.js'

export type TrackerLinkState = 'off' | 'connecting' | 'live' | 'down'

export interface TrackerHealth {
  state: TrackerLinkState
  lastOkAt: string | null
  error: string | null
  /** The error's notice where it has one (`NoticeError`): the page says it in its own language, with its fix (BTN-788). */
  notice?: Notice
}

export interface TrackerView {
  /** The id of the profile it runs on; `none:<kind>` for a tracker whose projects have no profile (`noProfile`). */
  name: string
  /** The adapter's name: `huly`, `github`, `linear`. */
  kind: string
  /** The profile's name; the adapter's title without a profile. */
  title: string
  projects: string[]
  /** The connected adapter can move a backlog task to `ToDo`. */
  ready: boolean
  /** The connected adapter can edit task labels. */
  relabel?: boolean
  /** The connected adapter can move a ready or started task back to the backlog status. */
  unready?: boolean
  /** The connected adapter searches titles and descriptions (`TaskSource.search`): the search bar's "Search descriptions" (BTN-2096). */
  searches?: boolean
  health: TrackerHealth
  /** Its profile is turned off (BTN-830): nothing of its host is reached, its projects' tasks are not read. */
  disabled?: true
  /** When each reader's tasks were last read in full, by its id (a project's, or a feed's); one not read yet has none. */
  readAt: Record<string, string>
  /**
   * When the link last turned `live` (BTN-830): a reader whose `readAt` is older was read before the tracker went down or
   * the service started, and a chain does not start by that list.
   */
  liveSince?: string
  /** Refused closes of merged tasks, by reader; retried on the next full read. In memory only. */
  completionFailures?: Record<string, Notice[]>
  /**
   * By reader, rechecked on every full read: the tracker says anyone may open a task there (`isPublic`) and the reader
   * takes tasks without a required label, so an outsider's task waits for "Into the chain" (BTN-1134). A reader of a
   * tracker without `isPublic` has none; a failed check keeps the last answer.
   */
  openToAll?: Record<string, boolean>
  /**
   * By reader, rechecked on every full read: its required labels that an issue template of its repository puts on for
   * any author (BTN-1130). A reader with none, or whose templates are not known, has no entry.
   */
  templateHits?: Record<string, TemplateHit[]>
  /**
   * By reader, read once each time the link turns live: why its vocabulary is refused while its tasks are read, such as
   * a Forgejo token without `read:organization` on an organization's repository (EKR-106). The tasks tools refuse
   * that reader's creates and edits, and a session's prompt goes without its line of roles. In memory only.
   */
  termsRefused?: Record<string, Notice>
  /**
   * By reader of a tracker with `closedPage` (BTN-1445): how many closed tasks of any milestone and age the tracker has
   * there, recounted when the live read's closed tasks change or every few minutes; a failed count keeps the last one.
   * The state's `archiveMore` comes of it. In memory only.
   */
  closedTotal?: Record<string, number>
  /** Status moves on a task's start or pull request that did not go through (BTN-554), by reader. In memory only. */
  moveFailures?: Record<string, Notice[]>
  /**
   * By reader, rechecked on every full read: the statuses its chain rules name that the tracker no longer lists, renamed
   * or removed there (BTN-1771); the event log writes each once. A reader with none has no entry; a failed read keeps
   * the last answer. In memory only.
   */
  missingStatuses?: Record<string, string[]>
}

/** The reader's last full read is since the link last turned live, and the link is live: a chain may start by it (BTN-830). */
export function readFresh(view: TrackerView, reader: string): boolean {
  const readAt = view.readAt[reader]
  return view.health.state === 'live' && readAt !== undefined && (view.liveSince === undefined || readAt >= view.liveSince)
}

export const worthBroadcast = (before: TrackerHealth, after: TrackerHealth): boolean =>
  before.state !== after.state || before.error !== after.error || before.lastOkAt === null
