import type { ModelNames, NamedModel } from './models-dev.js'

/** By model (`linkKey`) and account key, the model's name there (`EvenKeelState.modelNames`). A page-safe module. */
export type LinkedNames = Record<string, Record<string, string>>

export const linkKey = ({ provider, model }: NamedModel): string => `${provider}\n${model}`

/** The names of models by what the hub's state says of them; whether a model takes an effort is the hub's to check. */
export function linkedNames(links: LinkedNames | undefined): ModelNames {
  return {
    nameOn: (want, on) => links?.[linkKey(want)]?.[on.key] ?? (want.provider === on.provider ? want.model : null),
    takes: () => true,
  }
}
