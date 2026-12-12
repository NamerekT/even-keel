import type { AccountEntry } from '../../../src/account/model.js'
import { isLatest, latestFamily, LATEST, type NamedModel } from '../../../src/agent/models-dev.js'
import { EFFORTS, PROVIDERS } from '../../../src/agent/providers.js'
import { CLAUDE } from '../../../src/claude/name.js'
import { CODEX } from '../../../src/codex/name.js'
import { COPILOT } from '../../../src/copilot/name.js'
import type { Notice } from '../../../src/notice/notice.js'
import { OPENCODE } from '../../../src/opencode/name.js'
import { copilotFree } from '../../../src/opencode/support.js'
import type { ModelRoute, ModelRow, ModelRows } from '../../../src/sessions/model-view.js'
import type { ProfileFields } from '../../../src/sessions/profiles.js'
import { accessOf, type Access } from '../accounts.js'
import { t } from '../i18n/index.js'
import { shortModel } from '../ui/modelLabel.js'
import { effortsFor, type ProfileDraft } from './profileDraft.js'
import { providerName } from './settingsRun.js'

export type DraftModel = Pick<ProfileDraft, 'provider' | 'model'>

/** A line of the model field's list (BTN-2105). */
export interface ModelOffer {
  /** The text the field shows for it, one line's alone. */
  text: string
  /** Beside an empty text: what it is. */
  label?: string
  /** The ids a search finds it by. */
  keywords: string
  /** The agents that have it, in the order of `PROVIDERS`. */
  agents: string[]
  /** What it puts into the draft, the first one unless another agent is nearer (`modelOf`). */
  names: DraftModel[]
  efforts: string[] | null
}

const upper = (text: string) => text.slice(0, 1).toUpperCase() + text.slice(1)
const titleOf = (row: ModelRow): string => (row.latest !== undefined ? upper(shortModel(`${LATEST}${row.latest}`).name) : (row.title ?? row.names[0]!.model))

/** The level above, every model of `rows`, then each agent's own default. */
export function modelOffers(rows: readonly ModelRow[], agents: readonly string[]): ModelOffer[] {
  const texts = new Map<string, number>()
  for (const row of rows) texts.set(titleOf(row), (texts.get(titleOf(row)) ?? 0) + 1)
  return [
    { text: '', label: t.launch.editor.anyAgent, keywords: '', agents: [], names: [{ provider: '', model: '' }], efforts: null },
    ...rows.map((row) => ({
      text: texts.get(titleOf(row))! > 1 ? `${titleOf(row)} (${row.names[0]!.model})` : titleOf(row),
      keywords: [...new Set(row.names.map(({ model }) => model))].join(' '),
      agents: [...new Set(row.names.map(({ provider }) => provider))],
      names: row.names,
      efforts: row.efforts,
    })),
    ...agents.map((agent) => ({ text: t.launch.editor.agentDefault(providerName(agent)), keywords: '', agents: [agent], names: [{ provider: agent, model: '' }], efforts: null })),
  ]
}

const sameModel = (one: DraftModel, other: DraftModel) => one.provider === other.provider && one.model === other.model

/** The line the draft's model is of; `undefined` — typed by hand, or the models are not read yet. */
export function offerOf(offers: readonly ModelOffer[], draft: DraftModel): ModelOffer | undefined {
  const family = latestFamily(draft)
  return offers.find((offer) => offer.names.some((name) => sameModel(name, draft) || (family !== null && latestFamily(name) === family)))
}

/** What the field shows of the draft. */
export function modelText(offers: readonly ModelOffer[], draft: DraftModel): string {
  if (draft.provider === '') return ''
  return offerOf(offers, draft)?.text ?? (draft.model === '' ? t.launch.editor.agentDefault(providerName(draft.provider)) : isLatest(draft.model) ? upper(shortModel(draft.model).name) : draft.model)
}

/** The refusal with its model named as the field shows it, not by the id the service judges: the agent's default too. */
export function inFieldWords(notice: Notice, offers: readonly ModelOffer[], draft: DraftModel): Notice {
  const params = notice.params as { model?: unknown }
  if (typeof params.model !== 'string') return notice
  return { ...notice, params: { ...params, model: modelText(offers, { provider: draft.provider, model: params.model }) } } as Notice
}

/**
 * The model a text of the field names: a line's by its text or by an id of it, in the spelling of `agent`, whose account
 * is in use, where it has the model; else the text is an id of a model no list has, of the agent it looks like.
 */
export function modelOf(text: string, offers: readonly ModelOffer[], known: { agents: readonly string[]; open: readonly string[]; agent: string }): DraftModel {
  const wanted = text.trim()
  if (wanted === '') return { provider: '', model: '' }
  const same = (one: string) => one.toLowerCase() === wanted.toLowerCase()
  const nearest = (names: readonly DraftModel[]) => names.find(({ provider }) => provider === known.agent) ?? names[0]
  const found = nearest(offers.find((offer) => same(offer.text))?.names ?? []) ?? nearest(offers.flatMap((offer) => offer.names.filter(({ model }) => same(model))))
  return found ?? { provider: agentOf(wanted, known), model: wanted }
}

function agentOf(model: string, { agents, open, agent }: { agents: readonly string[]; open: readonly string[]; agent: string }): string {
  const looks = model.includes('/') ? OPENCODE : /^claude-/i.test(model) ? CLAUDE : /^gpt-/i.test(model) ? CODEX : null
  if (looks !== null && (looks === OPENCODE || agents.includes(looks))) return looks
  return (open.includes(agent) ? agent : open[0]) ?? (agent !== '' ? agent : (agents[0] ?? PROVIDERS[0]!))
}

/** The levels of effort to choose from: the model's own where they are known, and the one chosen, so that it is seen to be wrong. */
export function effortOptions(offer: ModelOffer | undefined, draft: Pick<ProfileDraft, 'provider' | 'effort'>): string[] {
  const levels = effortsFor(draft.provider).filter((effort) => offer?.efforts == null || offer.efforts.includes(effort))
  return draft.effort === '' || levels.includes(draft.effort) ? [...levels] : [...levels, draft.effort]
}

export interface RouteLine {
  agent: string
  access: Access
  /** The model's name there; `null` with `state` not `none` — the agent's default. */
  model: string | null
  /** `part` — it runs, some field does not reach the session; `none` — it does not run there. */
  state: 'full' | 'part' | 'none'
  /** Why it is not `full`. */
  why: ('free' | 'ceiling' | 'noWindow' | 'effort')[]
}

/** The routes of a profile, "agent + what pays for it": the accounts that differ in nothing are one line. */
export function routeLines(routes: readonly ModelRoute[], accounts: readonly AccountEntry[], { window }: Pick<ProfileFields, 'window'>): RouteLine[] {
  const lines = new Map<string, RouteLine>()
  for (const route of routes) {
    const entry = accounts.find((each) => each.key === route.account)
    if (entry === undefined || entry.removing || entry.needsLogin === true || entry.status?.loggedIn === false) continue
    const free = copilotFree(entry)
    const runs = route.has && !free
    const why: RouteLine['why'] = !runs
      ? free ? ['free'] : []
      : [...(window === null ? [] : entry.agent === OPENCODE ? ['ceiling' as const] : entry.agent === COPILOT ? ['noWindow' as const] : []), ...(route.effort ? [] : ['effort' as const])]
    const line: RouteLine = { agent: entry.agent, access: accessOf(entry), model: runs ? route.model : null, state: !runs ? 'none' : why.length > 0 ? 'part' : 'full', why }
    lines.set(JSON.stringify(line), line)
  }
  const rank = { full: 0, part: 0, none: 1 }
  return [...lines.values()].sort((one, other) => rank[one.state] - rank[other.state] || PROVIDERS.indexOf(one.agent) - PROVIDERS.indexOf(other.agent))
}

export const NO_ROWS: ModelRows = { rows: [], open: [] }
