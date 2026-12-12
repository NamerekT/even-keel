import type { AccountHome } from '../account/homes.js'
import type { ModelList } from '../agent/contract.js'
import { nearest } from '../agent/models.js'
import { isLatest, latestFamily, type NamedModel } from '../agent/models-dev.js'
import { fail, notice, type Notice } from '../notice/notice.js'
import { DEFAULT_MODELS } from '../settings/defaults.js'
import { runLabelText } from '../tracker/model.js'
import type { ProfileFields } from './profiles.js'

/** What the accounts and models.dev say of the models. */
export interface ModelFacts {
  /** The account folders of every agent on the hub. */
  homes(): AccountHome[]
  /** The account's models; `null` — its agent has no list or did not answer. */
  modelsOf(home: AccountHome): Promise<ModelList | null>
  /** The model's name in the account; `null` — it has none there (`ModelNames`). Asked after the account's list is read. */
  nameOn(want: NamedModel, home: AccountHome): string | null
  /** The model's own context in the account, in tokens; `null` — not known. */
  contextOf(home: AccountHome, model: string): Promise<number | null>
  /** The levels of effort the model takes; `null` — not known. */
  effortsOf(named: NamedModel): string[] | null
}

/** The model the fields run on: theirs, or the agent's default; `null` — the level above or the CLI decides. */
export function modelRun({ provider, model }: ProfileFields): NamedModel | null {
  const runs = provider === null ? null : (model ?? DEFAULT_MODELS[provider] ?? null)
  return runs === null ? null : { provider: provider!, model: runs }
}

/** Throws `profile.noEffort` for an effort the model itself does not take; its agent's levels are `profileFieldsOf`'s. */
export function checkEffort(facts: Pick<ModelFacts, 'effortsOf'>, fields: ProfileFields): void {
  const runs = modelRun(fields)
  const known = fields.effort === null || runs === null ? null : facts.effortsOf(runs)
  if (known !== null && !known.includes(fields.effort!)) throw fail('profile.noEffort', { effort: fields.effort!, model: runs!.model, known })
}

/**
 * The model and the window of a profile's fields against the accounts, the part of the check `profileFieldsOf` cannot
 * make (BTN-2104). Throws `profile.noModel` for a model no account has when every list of its agent is full, and
 * `profile.windowOver` for a window over the model's context on each account that names one. Returns the warning of a
 * model no list has when some are not full; `null` — nothing to say.
 */
export async function checkModel(facts: ModelFacts, fields: ProfileFields): Promise<Notice | null> {
  const { provider, model, window } = fields
  if (provider === null) return null
  const homes = facts.homes().filter((home) => home.agent === provider)
  const warning = model === null ? null : await unlisted(facts, homes, { provider, model })
  const runs = modelRun(fields)
  if (window === null || runs === null) return warning
  const contexts = (await Promise.all(homes.map((home) => facts.contextOf(home, facts.nameOn(runs, home) ?? runs.model)))).filter((each) => each !== null)
  const context = Math.max(...contexts)
  if (contexts.length > 0 && window > context) throw fail('profile.windowOver', { window, context, model: runs.model })
  return warning
}

async function unlisted(facts: ModelFacts, homes: AccountHome[], want: NamedModel): Promise<Notice | null> {
  const lists = await Promise.all(homes.map((home) => facts.modelsOf(home)))
  if (homes.some((home, at) => listed(facts, want, home, lists[at]!))) return null
  // Another agent's account may run the model by its own name: the profile starts there.
  const others = facts.homes().filter((home) => home.agent !== want.provider)
  if ((await Promise.all(others.map(async (home) => listed(facts, want, home, await facts.modelsOf(home))))).includes(true)) return null
  const params = { model: want.model, agent: runLabelText({ provider: want.provider, model: null }), known: nearest([...new Set(lists.flatMap((list) => list?.models ?? []))], latestFamily(want) ?? want.model) }
  if (!isLatest(want.model) && (lists.length === 0 || lists.some((list) => list === null || !list.complete))) return notice('profile.modelUnlisted', params)
  throw fail('profile.noModel', params)
}

/** Whether the account has the model: by its list, or by models.dev where the name is not merely the one written. */
function listed(facts: ModelFacts, want: NamedModel, home: AccountHome, list: ModelList | null): boolean {
  const name = facts.nameOn(want, home)
  if (name === null || isLatest(name)) return false
  if (list?.models.includes(name) === true || list?.unlisted?.includes(name) === true) return true
  return list?.complete !== true && (home.agent !== want.provider || isLatest(want.model))
}
