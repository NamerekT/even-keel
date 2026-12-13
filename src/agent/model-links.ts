import type { ModelNames, NamedModel } from './models-dev.js'

/** By model (`linkKey`) and account key, the model's name there (`EvenKeelState.modelNames`). A page-safe module. */
export type LinkedNames = Record<string, Record<string, string>>

/** By model (`linkKey`), the keys of the accounts whose model list does not have it (`EvenKeelState.modelLacks`). */
export type ModelLacks = Record<string, string[]>

/** What the page knows of the models in the accounts. */
export interface AccountModels extends ModelNames {
  /** The account's list is known not to have the model: the chain would wait there (BTN-2113). */
  lacks(want: NamedModel, account: string): boolean
}

export const linkKey = ({ provider, model }: NamedModel): string => `${provider}\n${model}`

/** The models by what the hub's state says of them; whether a model takes an effort is the hub's to check. */
export function linkedNames(links: LinkedNames | undefined, lacks?: ModelLacks): AccountModels {
  return {
    nameOn: (want, on) => links?.[linkKey(want)]?.[on.key] ?? (want.provider === on.provider ? want.model : null),
    takes: () => true,
    lacks: (want, account) => lacks?.[linkKey(want)]?.includes(account) === true,
  }
}
