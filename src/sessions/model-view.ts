import type { NamedModel } from '../agent/models-dev.js'
import type { Notice } from '../notice/notice.js'

/** One model of the profile editor's list, whatever the agents call it (BTN-2105). A page-safe module, types only. */
export interface ModelRow {
  /** Its names in the agents that have it, in the order of `PROVIDERS`: the first is the one a profile gets. */
  names: NamedModel[]
  /** As models.dev calls it; `null` — it knows none, the name is all there is. */
  title: string | null
  /** The levels of effort the model takes, of any agent; `null` — not known. */
  efforts: string[] | null
  /** The row is "the latest of the family", not a version. */
  latest?: string
}

/** The answer to `launch/models`. */
export interface ModelRows {
  rows: ModelRow[]
  /** The agents with an account whose list is not full: a model typed by hand may still be theirs. */
  open: string[]
}

/** Where a profile's model would run: one account folder of the hub. */
export interface ModelRoute {
  account: string
  /** Whether the account has the model; a list that is not full does not say no. */
  has: boolean
  /** The model's name there; `null` — it has none, or the agent's default runs. */
  model: string | null
  /** Whether the profile's effort goes to the session; yes when it names none. */
  effort: boolean
}

export interface LaunchProfileCheck {
  /** Why it would not be saved; `null` — it would. */
  problem: Notice | null
  /** It is saved, but its model may not be there (`profile.modelUnlisted`). */
  warning: Notice | null
}

/** The answer to `launch/check`: the check and where the draft would run, for the editor. */
export interface LaunchDraftCheck extends LaunchProfileCheck {
  routes: ModelRoute[]
}
