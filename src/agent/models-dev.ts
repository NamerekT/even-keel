import { CLAUDE } from '../claude/name.js'
import { CODEX } from '../codex/name.js'
import { COPILOT } from '../copilot/name.js'
import { OPENCODE } from '../opencode/name.js'
import { FREE_VENDOR, OPENCODE_VENDORS } from './model-slots.js'
import { EFFORTS } from './providers.js'

/** A model of one models.dev provider, the few facts Even Keel reads. */
export interface CatalogueModel {
  /** The models.dev provider: `anthropic`, `openai`, `github-copilot`, `openrouter` … */
  vendor: string
  /** Its id there, as the agent of that provider takes it. */
  id: string
  /** The same for one model at every provider: `canonical_model_id`; a variant with a price of its own is a model of its own. */
  key: string
  name: string
  family: string | null
  /** `YYYY-MM-DD`; empty — not told. */
  released: string
  context: number | null
  /** The effort levels it takes; `[]` — it has none, `null` — not told. */
  efforts: string[] | null
  free: boolean
  /** Deprecated, alpha or beta: never the latest of its family. */
  retired: boolean
}

/** A model as an agent names it: the two fields of a launch profile. */
export interface NamedModel {
  provider: string
  model: string
}

/** An account's side of a name: its agent, the models.dev providers it runs models of, and its models where they are known. */
export interface ModelPlace {
  agent: string
  vendors: readonly string[]
  /** `ModelList` of the account, as far as it is kept; absent — nothing is known of it. */
  list?: { models: readonly string[]; unlisted?: readonly string[]; complete: boolean } | null
}

/** What a profile's model is called where a session starts; the page and the hub answer it from different data. */
export interface ModelNames {
  /** The model's name in the account; `null` — it has none there, or nothing is known of it. */
  nameOn(want: NamedModel, on: { provider: string; key: string }): string | null
  /** Whether the model takes the effort; yes while nothing says it does not. */
  takes(named: NamedModel, effort: string): boolean
}

export const NO_NAMES: ModelNames = { nameOn: () => null, takes: () => true }

/** The prefix of "the latest of a family" (`latest:gpt-sol`): the model is found anew at each launch. */
export const LATEST = 'latest:'
/** Claude's CLI has names of its own for the latest model of these. */
const CLAUDE_LATEST: Readonly<Record<string, string>> = { opus: 'claude-opus', sonnet: 'claude-sonnet', haiku: 'claude-haiku' }
const VENDOR_OF: Readonly<Record<string, string>> = { [CLAUDE]: 'anthropic', [CODEX]: 'openai', [COPILOT]: 'github-copilot' }
/** The providers whose models are kept: those of the agents and of OpenCode's sign-ins. */
const VENDORS: readonly string[] = [...new Set([...Object.values(VENDOR_OF), ...OPENCODE_VENDORS])]

export const isLatest = (model: string): boolean => model.startsWith(LATEST)

/** The family whose latest model this name stands for; `null` — it is a version. */
export function latestFamily({ provider, model }: NamedModel): string | null {
  if (isLatest(model)) return model.slice(LATEST.length)
  return provider === CLAUDE ? (CLAUDE_LATEST[model] ?? null) : null
}

/** Whether two names of one agent mean one model: `sonnet` and `latest:claude-sonnet` do, the latest and a version of it do not. */
export function sameModel(one: NamedModel, other: NamedModel): boolean {
  const meant = ({ provider, model }: NamedModel) => {
    const name = model.trim().toLowerCase()
    const family = latestFamily({ provider, model: name })
    return family === null ? name : `${LATEST}${family}`
  }
  return one.provider === other.provider && meant(one) === meant(other)
}

/** The name of a family's latest model for the agent: Claude's own alias where it has one. */
export function latestName(agent: string, family: string): string {
  const alias = agent === CLAUDE ? Object.keys(CLAUDE_LATEST).find((each) => CLAUDE_LATEST[each] === family) : undefined
  return alias ?? `${LATEST}${family}`
}

/** The models.dev providers an account of the agent runs models of; `held` — the sign-ins of an OpenCode folder. */
export function vendorsOf(agent: string, held: readonly string[]): string[] {
  const own = VENDOR_OF[agent]
  if (own !== undefined) return [own]
  return [...OPENCODE_VENDORS.filter((vendor) => held.includes(vendor)), ...held.filter((vendor) => !OPENCODE_VENDORS.includes(vendor)), ...(held.includes(FREE_VENDOR) ? [] : [FREE_VENDOR])]
}

type Raw = Record<string, unknown>
const record = (value: unknown): Raw => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Raw) : {})
const text = (value: unknown): string => (typeof value === 'string' ? value : '')

/** The models of `https://models.dev/api.json`, or of OpenCode's copy of it, at the providers Even Keel knows. */
export function catalogueOf(body: unknown): CatalogueModel[] {
  return VENDORS.flatMap((vendor) => Object.entries(record(record(record(body)[vendor]).models)).map(([id, raw]) => modelOf(vendor, id, record(raw))))
}

/** A dated id is a snapshot of the model without the date. */
const DATED = /-20\d{6}$/
/** The variants models.dev gives the canonical id of the plain model, though they cost otherwise. */
const VARIANT = /[-:](free|pro|ultra-fast|fast)$/

function modelOf(vendor: string, id: string, raw: Raw): CatalogueModel {
  const { context } = record(raw.limit)
  const { input, output } = record(raw.cost)
  const variant = VARIANT.exec(id)?.[1]
  const named = variant === 'free'
  const key = (text(raw.canonical_model_id) || (id.includes('/') ? id : `${vendor}/${id}`)).toLowerCase().replace(DATED, '')
  return {
    vendor,
    id,
    key: variant === undefined || VARIANT.exec(key)?.[1] === variant ? key : `${key}:${variant}`,
    name: text(raw.name).replace(/^[^:/]{1,40}:\s+|\s*\(latest\)$/g, '').trim() || id,
    family: text(raw.family) || null,
    released: text(raw.release_date),
    context: typeof context === 'number' && Number.isSafeInteger(context) && context > 0 ? context : null,
    efforts: effortsIn(raw),
    free: named || (input === 0 && output === 0),
    retired: text(raw.status) !== '',
  }
}

function effortsIn(raw: Raw): string[] | null {
  if (raw.reasoning === false) return []
  if (!Array.isArray(raw.reasoning_options)) return null
  const effort = raw.reasoning_options.map(record).find((option) => option.type === 'effort')
  return Array.isArray(effort?.values) ? effort.values.filter((value): value is string => typeof value === 'string') : null
}

/** An id's words without its version: `gpt-6.1-sol` and the family `gpt-sol` have the same, `gpt-6.1-sol-healthcare` does not. */
const words = (name: string): string =>
  name
    .slice(name.lastIndexOf('/') + 1)
    .toLowerCase()
    .split(/[-_. :]/)
    .map((word) => word.replace(/\d+/g, ''))
    .filter((word) => word.length > 1)
    .join(' ')

/** The name of a model without its maker, spelled one way: `anthropic/claude-sonnet-5.6` and `claude-sonnet-5-6` are one, `claude-sonnet-5.6-fast` is not. */
const spelled = (id: string): string => id.slice(id.lastIndexOf('/') + 1).toLowerCase().replace(/[._:]/g, '-')
/** The providers that sell other makers' models: a key by one of these names no maker, the catalogue gave no canonical id. */
const RESELLERS: readonly string[] = ['github-copilot', 'openrouter', 'opencode-go', 'opencode']
const makerOf = (id: string): string => id.split('/')[0]!.toLowerCase()

/** Whether the family's latest is picked from the model: a version still offered, not a variant or a special edition. */
const isVersion = (model: CatalogueModel): boolean => model.family !== null && !model.retired && words(model.id) === words(model.family)

/** The models of models.dev, asked by any agent's name for one. */
export class ModelsDev implements Iterable<CatalogueModel> {
  private readonly byId = new Map<string, CatalogueModel>()
  private readonly byKey = new Map<string, CatalogueModel[]>()
  private readonly byFamily = new Map<string, CatalogueModel[]>()
  private readonly byName = new Map<string, CatalogueModel[]>()

  constructor(readonly models: readonly CatalogueModel[] = []) {
    for (const model of models) {
      this.byId.set(`${model.vendor}/${model.id}`, model)
      add(this.byKey, model.key, model)
      add(this.byName, spelled(model.id), model)
      if (isVersion(model)) add(this.byFamily, model.family!, model)
    }
  }

  [Symbol.iterator](): Iterator<CatalogueModel> {
    return this.models[Symbol.iterator]()
  }

  /** The model an agent's name stands for, never the latest of a family; `undefined` — models.dev has none. */
  find({ provider, model }: NamedModel): CatalogueModel | undefined {
    if (latestFamily({ provider, model }) !== null) return undefined
    const vendor = VENDOR_OF[provider]
    if (vendor !== undefined) return this.at(vendor, model)
    // A sign-in of OpenCode the catalogue is not kept for names its models mostly as their maker does.
    return this.byId.get(model) ?? this.byKey.get(model.toLowerCase())?.[0] ?? this.atRoute(model)
  }

  /**
   * The model of a provider by its id there. models.dev fills its providers' sections at different times (BTN-2227): one
   * it does not have there yet is the model of exactly that name at the others, its maker's facts first. A name that
   * fits two models, or whose canonical id says another one (`deepseek-v4-flash` of `deepseek-v4-flash-0731`), is none.
   */
  private at(vendor: string, id: string): CatalogueModel | undefined {
    const known = this.byId.get(`${vendor}/${id}`)
    if (known !== undefined) return known
    const same = (this.byName.get(spelled(id)) ?? []).filter(({ key }) => !RESELLERS.includes(makerOf(key)) && (!id.includes('/') || makerOf(key) === makerOf(id)))
    if (new Set(same.map(({ key }) => key)).size !== 1 || same.some((model) => spelled(model.key) !== spelled(model.id.replace(DATED, '')))) return undefined
    const twin = same.find((model) => model.vendor === vendor) ?? same.find((model) => model.vendor === makerOf(model.key)) ?? same[0]!
    return { ...twin, vendor, id }
  }

  /** `at` for OpenCode's `<provider>/<id>`, of a provider the catalogue is kept for. */
  private atRoute(model: string): CatalogueModel | undefined {
    const cut = model.indexOf('/')
    return VENDORS.includes(model.slice(0, cut)) ? this.at(model.slice(0, cut), model.slice(cut + 1)) : undefined
  }

  /** The models of the account's full list that models.dev does not have at its provider. */
  private ahead({ agent, list }: ModelPlace): CatalogueModel[] {
    if (list?.complete !== true) return []
    const vendor = VENDOR_OF[agent]
    return [...list.models, ...(list.unlisted ?? [])].flatMap((name) => {
      if (this.byId.has(vendor === undefined ? name : `${vendor}/${name}`)) return []
      return (vendor === undefined ? this.atRoute(name) : this.at(vendor, name)) ?? []
    })
  }

  /** Whether only the account's list can tell if it has the model: models.dev has others of the same maker there. */
  mayHave(want: NamedModel, place: ModelPlace): boolean {
    const family = latestFamily(want)
    const model = family === null ? this.find(want) : this.versions(family)[0]
    return model !== undefined && this.models.some(({ vendor, key }) => place.vendors.includes(vendor) && makerOf(key) === makerOf(model.key))
  }

  /** The latest model of a family in the account; `undefined` — it has none. */
  latest(family: string, place: ModelPlace): CatalogueModel | undefined {
    const ahead = this.ahead(place).filter((model) => model.family === family && isVersion(model))
    return this.best([...this.versions(family), ...ahead], place, (one, other) => other.released.localeCompare(one.released))
  }

  /** The families with a latest model of their own name, the version the family is newest by. */
  families(): string[] {
    return [...this.byFamily.keys()]
  }

  /** The models a family's latest is picked from, at every provider. */
  versions(family: string): readonly CatalogueModel[] {
    return this.byFamily.get(family) ?? []
  }

  /** Whether the catalogue has the model at all, or a version of the family. */
  knows(want: NamedModel): boolean {
    const family = latestFamily(want)
    return family === null ? this.find(want) !== undefined : this.versions(family).length > 0
  }

  /** What the model is called in the account; `null` — it is not there, as far as is known. */
  nameOn(want: NamedModel, place: ModelPlace): string | null {
    const family = latestFamily(want)
    if (family !== null) {
      const own = latestName(place.agent, family)
      if (!isLatest(own)) return own
      const found = this.latest(family, place)
      return found === undefined ? null : idFor(place.agent, found)
    }
    // Another sign-in of the same agent may name the model its own way; a provider models.dev is not kept for stays as written.
    if (want.provider === place.agent && (want.provider !== OPENCODE || lists(place, want.model) || place.vendors.includes(want.model.split('/')[0]!) || !VENDORS.includes(want.model.split('/')[0]!))) return want.model
    const model = this.find(want)
    const found = model === undefined ? undefined : this.best([...(this.byKey.get(model.key) ?? []), ...this.ahead(place).filter(({ key }) => key === model.key)], place, (one, other) => Number(one.retired) - Number(other.retired))
    return found === undefined ? null : idFor(place.agent, found)
  }

  /** The efforts the model takes in the agent, lowest first; `null` — not known. */
  effortsOf(named: NamedModel, place?: ModelPlace): string[] | null {
    const model = this.modelOf(named, place)
    return model === undefined || model.efforts === null ? null : (EFFORTS[named.provider] ?? []).filter((effort) => model.efforts!.includes(effort))
  }

  /** The model's context in tokens; `null` — not known. */
  contextOf(named: NamedModel, place?: ModelPlace): number | null {
    return this.modelOf(named, place)?.context ?? null
  }

  private modelOf(named: NamedModel, place?: ModelPlace): CatalogueModel | undefined {
    const family = latestFamily(named)
    return family === null ? this.find(named) : this.latest(family, place ?? { agent: named.provider, vendors: vendorsOf(named.provider, OPENCODE_VENDORS) })
  }

  private best(models: readonly CatalogueModel[], place: ModelPlace, order: (one: CatalogueModel, other: CatalogueModel) => number): CatalogueModel | undefined {
    const rank = (model: CatalogueModel) => place.vendors.indexOf(model.vendor)
    return models
      .filter((model) => rank(model) >= 0 && has(place, model))
      .sort((one, other) => order(one, other) || rank(one) - rank(other) || one.id.length - other.id.length)[0]
  }
}

/** The name the agent takes for a model of models.dev. */
export const idFor = (agent: string, model: CatalogueModel): string => (agent === OPENCODE ? `${model.vendor}/${model.id}` : model.id)

const lists = ({ list }: ModelPlace, name: string): boolean => list?.models.includes(name) === true || list?.unlisted?.includes(name) === true

function has(place: ModelPlace, model: CatalogueModel): boolean {
  if (place.list?.complete === true) return lists(place, idFor(place.agent, model))
  // Without its sign-in OpenCode's own provider gives only the free models; its list, once read, says the rest.
  return place.agent !== OPENCODE || model.vendor !== FREE_VENDOR || place.vendors[0] === FREE_VENDOR || model.free
}

function add<T>(map: Map<string, T[]>, key: string, value: T): void {
  const kept = map.get(key)
  if (kept === undefined) map.set(key, [value])
  else kept.push(value)
}
