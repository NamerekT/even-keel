import type { AccountHome } from '../account/homes.js'
import type { ModelList } from '../agent/contract.js'
import { nearest } from '../agent/models.js'
import { fail, notice, type Notice } from '../notice/notice.js'
import { DEFAULT_MODELS } from '../settings/defaults.js'
import { runLabelText } from '../tracker/model.js'
import type { ProfileFields } from './profiles.js'

/** What the accounts say of their models. */
export interface ModelFacts {
  /** The account folders of the agent on the hub. */
  homes(agent: string): AccountHome[]
  /** The account's models; `null` — its agent has no list or did not answer. */
  modelsOf(home: AccountHome): Promise<ModelList | null>
  /** The model's own context in the account, in tokens; `null` — not known. */
  contextOf(home: AccountHome, model: string): Promise<number | null>
}

/**
 * The model and the window of a profile's fields against the accounts of its agent, the part of the check
 * `profileFieldsOf` cannot make (BTN-2104). Throws `profile.noModel` for a model no account has when every list is full,
 * and `profile.windowOver` for a window over the model's context on each account that names one. Returns the warning of a
 * model no list has when some are not full; `null` — nothing to say.
 */
export async function checkModel(facts: ModelFacts, { provider, model, window }: ProfileFields): Promise<Notice | null> {
  if (provider === null) return null
  const homes = facts.homes(provider)
  const warning = model === null ? null : await unlisted(facts, homes, provider, model)
  const runs = model ?? DEFAULT_MODELS[provider] ?? null
  if (window === null || runs === null) return warning
  const contexts = (await Promise.all(homes.map((home) => facts.contextOf(home, runs)))).filter((each) => each !== null)
  const context = Math.max(...contexts)
  if (contexts.length > 0 && window > context) throw fail('profile.windowOver', { window, context, model: runs })
  return warning
}

async function unlisted(facts: ModelFacts, homes: AccountHome[], provider: string, model: string): Promise<Notice | null> {
  const lists = await Promise.all(homes.map((home) => facts.modelsOf(home)))
  if (lists.some((list) => list?.models.includes(model) === true || list?.unlisted?.includes(model) === true)) return null
  const agent = runLabelText({ provider, model: null })
  if (lists.length === 0 || lists.some((list) => list === null || !list.complete)) return notice('profile.modelUnlisted', { model, agent })
  throw fail('profile.noModel', { model, agent, known: nearest([...new Set(lists.flatMap((list) => list!.models))], model) })
}
