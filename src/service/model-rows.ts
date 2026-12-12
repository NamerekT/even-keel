import type { AccountHome } from '../account/homes.js'
import type { ModelList } from '../agent/contract.js'
import { isLatest, latestFamily, latestName, type CatalogueModel, type ModelPlace, type ModelsDev, type NamedModel } from '../agent/models-dev.js'
import { PROVIDERS } from '../agent/providers.js'
import type { ModelRoute, ModelRow, ModelRows } from '../sessions/model-view.js'
import type { ProfileFields } from '../sessions/profiles.js'
import { modelRun } from '../sessions/profile-check.js'

export interface RowsAccount {
  place: ModelPlace
  list: ModelList | null
}

/** A family whose own-named models are this much behind its others moved on to other names: its "latest" is an old one. */
const STALE_MS = 45 * 24 * 60 * 60_000

/** The models of every connected account, one row a model: by agent, the newest family first, its latest ahead. */
export function modelRows(catalogue: ModelsDev, accounts: readonly RowsAccount[]): ModelRows {
  const rows = new Map<string, { row: ModelRow; model?: CatalogueModel }>()
  const put = (key: string, name: NamedModel, model: CatalogueModel | undefined, latest?: string) => {
    const kept = rows.get(key)
    if (kept === undefined) rows.set(key, { model, row: { names: [name], title: latest === undefined ? (model?.name ?? null) : null, efforts: model?.efforts ?? null, ...(latest !== undefined && { latest }) } })
    else if (!kept.row.names.some((each) => each.provider === name.provider && each.model === name.model)) kept.row.names.push(name)
  }
  const families = offeredFamilies(catalogue)
  for (const { place, list } of [...accounts].sort((one, other) => PROVIDERS.indexOf(one.place.agent) - PROVIDERS.indexOf(other.place.agent))) {
    const provider = place.agent
    const own = new Set(families)
    for (const model of list?.models ?? []) {
      const alias = latestFamily({ provider, model })
      if (alias !== null) own.add(alias)
      else {
        const known = catalogue.find({ provider, model })
        put(known?.key ?? `${provider}\n${model}`, { provider, model }, known)
      }
    }
    for (const family of own) {
      const latest = catalogue.latest(family, place)
      const name = latestName(provider, family)
      // Claude Code knows its aliases by itself, with models.dev out of reach too.
      if (latest !== undefined || (!isLatest(name) && list?.models.includes(name) === true)) put(`latest\n${family}`, { provider, model: name }, latest, family)
    }
  }
  return {
    rows: inOrder([...rows.values()]),
    open: PROVIDERS.filter((agent) => accounts.some(({ place, list }) => place.agent === agent && list?.complete !== true)),
  }
}

/** The families worth a "latest" row: with a version to move on from, and still released under their own name. */
function offeredFamilies(catalogue: ModelsDev): string[] {
  const newest = new Map<string, string>()
  for (const { family, key, retired, released } of catalogue) {
    if (family === null || retired || released <= (newest.get(family) ?? '')) continue
    // An edition of a version (`gpt-6-luna-healthcare`) comes out later than it and says nothing of the family's names.
    if (!catalogue.versions(family).some((version) => key.startsWith(`${version.key}-`))) newest.set(family, released)
  }
  return catalogue.families().filter((family) => {
    const versions = catalogue.versions(family)
    const last = versions.reduce((found, { released }) => (released > found ? released : found), '')
    return new Set(versions.map(({ key }) => key)).size > 1 && Date.parse(newest.get(family) ?? last) - Date.parse(last) <= STALE_MS
  })
}

function inOrder(rows: { row: ModelRow; model?: CatalogueModel }[]): ModelRow[] {
  const familyOf = ({ row, model }: (typeof rows)[number]) => row.latest ?? model?.family ?? ''
  const agentOf = ({ row }: (typeof rows)[number]) => PROVIDERS.indexOf(row.names[0]!.provider)
  const newest = new Map<string, string>()
  for (const each of rows) {
    const key = `${agentOf(each)}\n${familyOf(each)}`
    const released = each.model?.released ?? ''
    if (released > (newest.get(key) ?? '')) newest.set(key, released)
  }
  const ageOf = (each: (typeof rows)[number]) => (familyOf(each) === '' ? (each.model?.released ?? '') : (newest.get(`${agentOf(each)}\n${familyOf(each)}`) ?? ''))
  return rows
    .sort(
      (one, other) =>
        agentOf(one) - agentOf(other) ||
        ageOf(other).localeCompare(ageOf(one)) ||
        familyOf(one).localeCompare(familyOf(other)) ||
        Number(other.row.latest !== undefined) - Number(one.row.latest !== undefined) ||
        (other.model?.released ?? '').localeCompare(one.model?.released ?? '') ||
        (one.row.title ?? one.row.names[0]!.model).localeCompare(other.row.title ?? other.row.names[0]!.model),
    )
    .map(({ row }) => row)
}

export interface RouteFacts {
  homes(): AccountHome[]
  nameOn(want: NamedModel, home: AccountHome): string | null
  /** Whether the kept list of the account says it does not have the model. */
  lacks(home: AccountHome, model: string): boolean
  takes(named: NamedModel, effort: string): boolean
}

/** Where the fields would run on the hub's accounts, by what is known now; `[]` — the model is the level above's. */
export function modelRoutes(facts: RouteFacts, fields: ProfileFields): ModelRoute[] {
  const { provider, model, effort } = fields
  if (provider === null) return []
  const runs = modelRun(fields)
  return facts.homes().flatMap((home) => {
    if (runs === null || model === null) return home.agent === provider ? [{ account: home.key, has: true, model: runs?.model ?? null, effort: runs === null || effort === null || facts.takes(runs, effort) }] : []
    const name = facts.nameOn(runs, home)
    const has = name !== null && !facts.lacks(home, name)
    return [{ account: home.key, has, model: has ? name : null, effort: !has || effort === null || facts.takes({ provider: home.agent, model: name }, effort) }]
  })
}
