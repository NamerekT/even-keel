import { join } from 'node:path'
import type { AccountHome } from '../account/homes.js'
import { OPENCODE_VENDORS } from '../agent/model-slots.js'
import { linkKey, type LinkedNames } from '../agent/model-links.js'
import { downloadModelsDev } from '../agent/models-dev-download.js'
import { ModelsDevStore } from '../agent/models-dev-store.js'
import { latestFamily, vendorsOf, type ModelNames, type ModelPlace, type NamedModel, type ModelsDev } from '../agent/models-dev.js'
import { credentials, readAuth } from '../opencode/home.js'
import type { ProfileFields } from '../sessions/profiles.js'
import { OPENCODE } from '../opencode/name.js'
import { readCatalogue } from '../opencode/window.js'
import type { MachineContext } from './machine-context.js'

export function wireModelsDev(ctx: Pick<MachineContext, 'stateDir' | 'homes' | 'machineChanged'>): ModelsDevStore {
  return new ModelsDevStore({
    file: join(ctx.stateDir, 'models-dev.json'),
    download: downloadModelsDev,
    copies: () => Promise.all(ctx.homes.list().filter((home) => home.agent === OPENCODE).map((home) => readCatalogue(home.dir))),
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
 * alone says no is read behind the answer: the chain asks on every step.
 */
function nameIn(ctx: NamesContext, want: NamedModel, home: AccountHome, place: ModelPlace): string | null {
  const catalogue = ctx.modelsDev.current
  const name = catalogue.nameOn(want, place)
  const behind = place.list == null ? name !== null : name === null && catalogue.nameOn(want, { ...place, list: null }) !== null
  if (behind) void ctx.models.readLater(home)?.then(() => ctx.machineChanged())
  return name
}

export interface AccountModelNames extends ModelNames {
  /**
   * What the page needs to judge a launch choice by itself (`linkedNames`): the names of these models in every account
   * that takes them by another name than written or is another agent's. The rest of the pairs have no key.
   */
  links(wants: Iterable<Pick<ProfileFields, 'provider' | 'model'>>): LinkedNames
}

/** The names of a profile's model in this host's account folders (BTN-2105). */
export function wireModelNames(ctx: NamesContext): AccountModelNames {
  return {
    nameOn: (want, on) => {
      if (want.provider === on.provider && want.provider !== OPENCODE && latestFamily(want) === null) return want.model
      const home = ctx.homes.find(on.key)
      // A folder that is not there stops the launch by itself: its name is the one any account of the agent would have.
      return home?.agent === on.provider ? nameIn(ctx, want, home, placeOf(ctx, home)) : ctx.modelsDev.current.nameOn(want, { agent: on.provider, vendors: vendorsOf(on.provider, OPENCODE_VENDORS) })
    },
    takes: (named, effort) => ctx.modelsDev.current.effortsOf(named)?.includes(effort) ?? true,
    links: (wants) => {
      const places = ctx.homes.list().map((home) => ({ home, place: placeOf(ctx, home) }))
      const links: LinkedNames = {}
      for (const { provider, model } of wants) {
        if (provider === null || model === null || links[linkKey({ provider, model })] !== undefined) continue
        const names = places.flatMap(({ home, place }) => {
          const name = nameIn(ctx, { provider, model }, home, place)
          return name === null || (home.agent === provider && name === model) ? [] : [[home.key, name]]
        })
        if (names.length > 0) links[linkKey({ provider, model })] = Object.fromEntries(names)
      }
      return links
    },
  }
}
