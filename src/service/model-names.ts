import { join } from 'node:path'
import type { AccountHome } from '../account/homes.js'
import { OPENCODE_VENDORS } from '../agent/model-slots.js'
import { linkKey, type LinkedNames, type ModelLacks } from '../agent/model-links.js'
import { downloadModelsDev } from '../agent/models-dev-download.js'
import { MODEL_PRICES_FILE } from '../agent/models-dev-prices.js'
import { ModelsDevStore } from '../agent/models-dev-store.js'
import { isLatest, latestFamily, vendorsOf, type ModelNames, type ModelPlace, type NamedModel, type ModelsDev } from '../agent/models-dev.js'
import { EFFORTS } from '../agent/providers.js'
import { credentials, readAuth } from '../opencode/home.js'
import type { ModelRefusals } from '../sessions/launch.js'
import type { ProfileFields } from '../sessions/profiles.js'
import { OPENCODE } from '../opencode/name.js'
import { readModelsDev } from '../opencode/window.js'
import type { MachineContext } from './machine-context.js'

export function wireModelsDev(ctx: Pick<MachineContext, 'stateDir' | 'homes' | 'machineChanged'>): ModelsDevStore {
  return new ModelsDevStore({
    file: join(ctx.stateDir, 'models-dev.json'),
    prices: join(ctx.stateDir, MODEL_PRICES_FILE),
    download: downloadModelsDev,
    copies: () => Promise.all(ctx.homes.list().filter((home) => home.agent === OPENCODE).map((home) => readModelsDev(home.dir))),
    now: () => Date.now(),
    log: (line) => console.warn(line),
    onChange: () => ctx.machineChanged(),
  })
}

/** The versions of Claude's models still offered, the newest first. */
export const claudeVersions = (catalogue: ModelsDev): string[] =>
  catalogue.models.filter((model) => model.vendor === 'anthropic' && !model.retired).sort((one, other) => other.released.localeCompare(one.released) || one.id.length - other.id.length).map((model) => model.id)

export type NamesContext = Pick<MachineContext, 'homes' | 'models' | 'modelsDev' | 'machineChanged'>

/** The account folder as models.dev is asked of it, with the models kept of it so far. */
export function placeOf(ctx: Pick<NamesContext, 'models'>, home: AccountHome): ModelPlace {
  return { agent: home.agent, vendors: vendorsOf(home.agent, home.agent === OPENCODE ? Object.keys(credentials(readAuth(home.dir))) : []), list: ctx.models.kept(home) }
}

/**
 * The model's name in the folder, by models.dev and the kept list; `null` — it has none. A list that is not read yet or
 * alone says no is read behind the answer: the chain asks on every step. So is one not read yet that may have a model
 * models.dev does not have there (BTN-2227).
 */
function nameIn(ctx: NamesContext, want: NamedModel, home: AccountHome, place: ModelPlace): string | null {
  const catalogue = ctx.modelsDev.current
  const name = catalogue.nameOn(want, place)
  const behind = place.list == null ? name !== null || catalogue.mayHave(want, place) : name === null && catalogue.nameOn(want, { ...place, list: null }) !== null
  if (behind) void ctx.models.readLater(home)?.then(() => ctx.machineChanged())
  return name
}

export interface AccountModelNames extends ModelNames, ModelRefusals {
  /** The efforts the model takes, a family's latest in any account of its agent; `null` — not known. */
  effortsOf(named: NamedModel): string[] | null
  /**
   * What the page needs to judge a launch choice by itself (`linkedNames`): the names of these models in every account
   * that takes them by another name than written or is another agent's. The rest of the pairs have no key.
   */
  links(wants: Iterable<WantedModel>): LinkedNames
  /**
   * The accounts each of these models is known not to be in (BTN-2113), by the rule a launch is refused by: those of its
   * own agent and those it has a name in. An account of another agent without a name for it is no key: `links` says that.
   */
  lacks(wants: Iterable<WantedModel>): ModelLacks
}

type WantedModel = Pick<ProfileFields, 'provider' | 'model'>

/** The names of a profile's model in this host's account folders (BTN-2105). */
export function wireModelNames(ctx: NamesContext): AccountModelNames {
  /** Each model once, with what every folder calls it; a model with nothing to say has no key. */
  const byModel = <T, R>(wants: Iterable<WantedModel>, one: (home: AccountHome, name: string | null, want: NamedModel) => T[], all: (found: T[]) => R): Record<string, R> => {
    const places = ctx.homes.list().map((home) => ({ home, place: placeOf(ctx, home) }))
    const seen = new Set<string>()
    const told: Record<string, R> = {}
    for (const { provider, model } of wants) {
      if (provider === null || model === null) continue
      const want = { provider, model }
      const key = linkKey(want)
      if (seen.has(key)) continue
      seen.add(key)
      const found = places.flatMap(({ home, place }) => one(home, nameIn(ctx, want, home, place), want))
      if (found.length > 0) told[key] = all(found)
    }
    return told
  }
  const effortsOf = (named: NamedModel): string[] | null => {
    const catalogue = ctx.modelsDev.current
    const places = isLatest(named.model) ? ctx.homes.list().filter((home) => home.agent === named.provider).map((home) => placeOf(ctx, home)) : []
    const latest = places.filter((place) => catalogue.nameOn(named, place) !== null).map((place) => catalogue.effortsOf(named, place))
    if (latest.length === 0) return catalogue.effortsOf(named)
    return latest.includes(null) ? null : (EFFORTS[named.provider] ?? []).filter((effort) => latest.some((efforts) => efforts!.includes(effort)))
  }
  /** A folder that is not there stops the launch by itself: its place is the one any account of the agent would have. */
  const placeOn = (on: { provider: string; key: string }): { home?: AccountHome; place: ModelPlace } => {
    const home = ctx.homes.find(on.key)
    return home?.agent === on.provider ? { home, place: placeOf(ctx, home) } : { place: { agent: on.provider, vendors: vendorsOf(on.provider, OPENCODE_VENDORS) } }
  }
  const nameOn: ModelNames['nameOn'] = (want, on) => {
    if (want.provider === on.provider && want.provider !== OPENCODE && latestFamily(want) === null) return want.model
    const { home, place } = placeOn(on)
    return home === undefined ? ctx.modelsDev.current.nameOn(want, place) : nameIn(ctx, want, home, place)
  }
  return {
    effortsOf,
    nameOn,
    rulesOut: (want, on) => {
      const catalogue = ctx.modelsDev.current
      if (nameOn(want, on) !== null || !catalogue.knows(want)) return false
      const { place } = placeOn(on)
      return place.list != null || !catalogue.mayHave(want, place)
    },
    takes: (named, effort) => effortsOf(named)?.includes(effort) ?? true,
    links: (wants) =>
      byModel(wants, (home, name, want) => (name === null || (home.agent === want.provider && name === want.model) ? [] : [[home.key, name] as const]), (names) => Object.fromEntries(names)),
    lacks: (wants) =>
      byModel(wants, (home, name, want) => ((name === null && home.agent !== want.provider) || ctx.models.missing(home, name ?? want.model) === null ? [] : [home.key]), (keys) => keys),
  }
}
