// The page's form of the state database's Postgres (BTN-2163). Only types here: the page imports it.
import type { Notice } from '../notice/notice.js'

/** The event `blocked`: why the service started nothing and, after a save of the form, when the start last tried again. */
export type BlockedNotice = Notice & { tried?: string }

/** What the form sends; an empty password keeps the one set. */
export interface StateDbForm {
  host: string
  port: number
  name: string
  user: string
  password: string
}

/** What the form shows of `EVEN_KEEL_DB_*`: never the password. */
export interface StateDbFields {
  host: string
  port: number
  name: string
  user: string
  passwordSet: boolean
}

/** What `GET /api/storage` of the page blocked on its database answers. */
export interface BlockedStateDb {
  fields: StateDbFields
  /** The service may go back to the database in its folder: one is there, and its state was never moved out. */
  back: boolean
}

/** The body of `POST /api/storage` of the blocked page. */
export type BlockedStateDbChange = { mode: 'server'; server: StateDbForm } | { mode: 'local' }
