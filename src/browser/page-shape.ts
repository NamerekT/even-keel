/** What a watched tab tells of its page, without the notices, as `tab-input.ts`: the desktop app is built with this file. */
import type { Box, PlaceSpot } from './place.js'

/** Where the agent's step is about to act, in the page's CSS pixels. */
export interface TabCursor {
  x: number
  y: number
  /** The step of `tab_act`: `click`, `type`… */
  act: string
  /** The element's own name, never what it holds; a key for `press`. */
  name: string | null
  /** Grows with every press: the page draws a wave for each. */
  n: number
}

export const PICKED_FIELDS = ['date', 'datetime-local', 'month', 'week', 'time', 'color'] as const

export interface PickOption {
  /** Its index in the page's list; of a suggestion — what it puts into the field. */
  value: string
  label: string
  /** What the page says of a suggestion beside its value. */
  note?: string
  group: string | null
  /** Shown, but cannot be picked. */
  off: boolean
}

/** A list, a calendar or a palette open in the page: the browser draws it in a window of its own, which the picture does not have (BTN-2316). */
export interface PagePicker {
  id: string
  /** `datalist` — the suggestions of a field the person types in: the keyboard stays with the page (BTN-2317). */
  type: 'select' | 'datalist' | (typeof PICKED_FIELDS)[number]
  name: string | null
  /** Where the field stands, in the page's CSS pixels. */
  box: { x: number; y: number; width: number; height: number }
  /** Empty for `datalist`: what is typed is in the picture. */
  value: string
  /** Of a `select` and a `datalist`. */
  options: PickOption[]
  /** The field's own limits, empty — none. */
  min: string
  max: string
  step: string
}

/** An open tab of the session, whichever of them is watched (BTN-2390). */
export interface OpenTab {
  /** Its own for as long as it is open: a name is given again once its tab is closed. */
  id: string
  name: string
  /** Whose doing made a page open it: a page that did it by itself counts as the agent's; `null` — no page opened it. */
  opener: 'agent' | 'person' | null
  /** The person's name for it. */
  label: string | null
  url: string
}


/** A site in the way (BTN-2705): a captcha a person can pass, or a refusal of this browser as a robot's. */
export type Wall = 'captcha' | 'blocked'

/** What a watched tab is and who drives it: told whole at every change. */
export interface PageOf<Failure> {
  url: string
  title: string
  /** The person's name for the tab. */
  label: string | null
  back: boolean
  forward: boolean
  loading: boolean
  driver: 'agent' | 'person' | null
  /** The agent's step waits for the person to be done. */
  waits: boolean
  cursor: TabCursor | null
  /** The text selected in the page: the person's browser takes it for "copy" without asking anybody. */
  selection: string
  /** Why the address the person wrote did not open, or a tab the page opened was closed (`browser.popupFull`). */
  failed: Failure | null
  /** The address, without parameters, whose mirror differs from the page even drawn anew (BTN-2483). */
  inexact?: string
  wall?: Wall
  /** The tab makes sound now (BTN-2481). */
  audible?: boolean
  picker: PagePicker | null
  /** The element lit up by `look`. */
  under: Box | null
  /** Where the marked places are, those of every viewer. */
  spots: PlaceSpot[]
  /** Every open tab of the session, this one too, the oldest first. */
  tabs: OpenTab[]
}
