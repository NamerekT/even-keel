import { linkKey, type LinkedNames, type ModelLacks } from '../../../src/agent/model-links.js'
import { PROVIDERS } from '../../../src/agent/providers.js'
import { fail, notice, noticeOf, type Notice } from '../../../src/notice/notice.js'
import { profileFieldsOf, profileNameOf, type RunProfile } from '../../../src/sessions/profiles.js'
import { taskRun, type TaskRun } from '../../../src/sessions/runs.js'
import type { LaunchDraftCheck, ModelRoute, ModelRow, ModelRows } from '../../../src/sessions/model-view.js'
import type { EvenKeelState } from '../../../src/state.js'
import { runLabelText } from '../../../src/tracker/model.js'
import { FAKE_LIMITS, fakeAccount, fakeModels } from './fakeAccounts.js'
import { changedRunLevels } from './fakeRunLevels.js'

/** The context of the fake's models: a window over it is refused, as the service does. */
const CONTEXT = 1_000_000
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']

/** The fake's models.dev: a model by its names in the agents. */
const LINKED: ModelRow[] = [
  { latest: 'claude-opus', title: null, efforts: EFFORTS, names: [{ provider: 'claude', model: 'opus' }, { provider: 'opencode', model: 'latest:claude-opus' }, { provider: 'copilot', model: 'latest:claude-opus' }] },
  { title: 'Claude Opus 5.5', efforts: EFFORTS, names: [{ provider: 'claude', model: 'claude-opus-5-5' }, { provider: 'opencode', model: 'anthropic/claude-opus-5-5' }, { provider: 'copilot', model: 'claude-opus-5.5' }] },
  { latest: 'claude-sonnet', title: null, efforts: EFFORTS, names: [{ provider: 'claude', model: 'sonnet' }, { provider: 'opencode', model: 'latest:claude-sonnet' }, { provider: 'copilot', model: 'latest:claude-sonnet' }] },
  { title: 'Claude Sonnet 5.5', efforts: EFFORTS, names: [{ provider: 'claude', model: 'claude-sonnet-5-5' }, { provider: 'opencode', model: 'anthropic/claude-sonnet-5-5' }, { provider: 'copilot', model: 'claude-sonnet-5.5' }] },
  { latest: 'claude-haiku', title: null, efforts: [], names: [{ provider: 'claude', model: 'haiku' }] },
  { title: 'Claude Haiku 5.5', efforts: [], names: [{ provider: 'claude', model: 'claude-haiku-5-5' }] },
  { latest: 'gpt-sol', title: null, efforts: EFFORTS, names: [{ provider: 'codex', model: 'latest:gpt-sol' }, { provider: 'opencode', model: 'latest:gpt-sol' }, { provider: 'copilot', model: 'latest:gpt-sol' }] },
  { title: 'GPT-6.1 Sol', efforts: EFFORTS, names: [{ provider: 'codex', model: 'gpt-6.1-sol' }, { provider: 'opencode', model: 'openai/gpt-6.1-sol' }, { provider: 'copilot', model: 'gpt-6.1-sol' }] },
  // Every agent names the family, only Codex has a version of it: the accounts without a profile's model (BTN-2113).
  { latest: 'gpt-luna', title: null, efforts: ['low', 'medium', 'high'], names: [{ provider: 'codex', model: 'latest:gpt-luna' }, { provider: 'opencode', model: 'latest:gpt-luna' }] },
  { title: 'GPT-6 Luna', efforts: ['low', 'medium', 'high'], names: [{ provider: 'codex', model: 'gpt-6-luna' }] },
]

/** `launch/models`: the models of the fake's accounts, a row each. */
export function fakeModelRows(state: EvenKeelState, mode: string | null = null): ModelRows {
  const agents = PROVIDERS.filter((agent) => state.account.accounts.some((entry) => entry.agent === agent))
  const lists = new Map(agents.map((agent) => [agent, fakeModels(state.account, state.account.accounts.find((entry) => entry.agent === agent)!.key, mode)]))
  const linked = LINKED.map((row) => ({ ...row, names: row.names.filter(({ provider }) => agents.includes(provider)) })).filter((row) => row.names.length > 0)
  const named = new Set(LINKED.flatMap((row) => row.names.map(({ provider, model }) => `${provider} ${model}`)))
  const rest = agents.flatMap((provider) => (lists.get(provider)?.models ?? []).filter((model) => !named.has(`${provider} ${model}`)).map((model): ModelRow => ({ names: [{ provider, model }], title: null, efforts: null })))
  return { rows: [...linked, ...rest], open: agents.filter((agent) => lists.get(agent)?.complete !== true) }
}

const rowOf = (provider: string | null, model: string | null) => LINKED.find((row) => row.names.some((name) => name.provider === provider && name.model === model))

/** The names of the fake's profiles in the accounts of other agents (`EvenKeelState.modelNames`). */
export function fakeModelNames(state: EvenKeelState): LinkedNames {
  return Object.fromEntries(
    wantsOf(state).flatMap(({ provider, model }) => {
      const row = provider === null || model === null ? undefined : rowOf(provider, model)
      if (row === undefined) return []
      const names = state.account.accounts.flatMap((entry) => {
        const name = entry.agent === provider ? undefined : namedIn(row, entry.agent)
        return name === undefined ? [] : [[entry.key, name]]
      })
      return [[linkKey({ provider: provider!, model: model! }), Object.fromEntries(names)]]
    }),
  )
}

const wantsOf = (state: EvenKeelState) => [...state.config.profiles, ...Object.values(state.runs).flatMap((runs) => Object.values(runs))]

/** The fake's accounts of a model's own agent that do not have it (`EvenKeelState.modelLacks`). */
export function fakeModelLacks(state: EvenKeelState): ModelLacks {
  return Object.fromEntries(
    wantsOf(state).flatMap(({ provider, model }) => {
      const row = rowOf(provider, model)
      if (row === undefined || namedIn(row, provider!) !== undefined) return []
      return [[linkKey({ provider: provider!, model: model! }), state.account.accounts.filter((entry) => entry.agent === provider).map((entry) => entry.key)]]
    }),
  )
}

/** `?chain=unknownModel`: ABC-6 runs on a profile its OpenCode account has no model for, and ABC's chain waits on it (BTN-2113). */
export function withUnknownModel(state: EvenKeelState): EvenKeelState {
  const profile: RunProfile = { id: 'luna', name: 'GPT Luna', provider: 'opencode', model: 'latest:gpt-luna', effort: 'high', window: null, prompt: null }
  const { accounts } = fakeAccount('opencode', false, FAKE_LIMITS)
  const account = { ...state.account, accounts: accounts.map((entry) => (entry.key === 'opencode' ? { ...entry, name: 'OpenCode Zen' } : entry)) }
  const error = notice('chain.unknownModel', { task: 'ABC-6', model: profile.model!, agent: 'OpenCode', account: 'opencode', known: ['opencode/big-pickle'] })
  return {
    ...state,
    account,
    runs: { ...state.runs, ABC: { ...state.runs.ABC, 'ABC-6': taskRun({ profile: profile.id, account: { provider: 'opencode', key: 'opencode' } }) } },
    config: { ...state.config, profiles: [...state.config.profiles, profile] },
    chain: { ...state.chain, active: state.chain.active.map((lane) => (lane.project === 'ABC' ? { ...lane, current: null, paused: true, error } : lane)) },
  }
}

/**
 * `?models=otherAgent`: tasks whose profile is of one agent and whose account is of another (BTN-2114), and moved
 * profiles of one long model told apart by their windows.
 */
export function withOtherAgent(state: EvenKeelState): EvenKeelState {
  const { accounts } = fakeAccount('opencodeCopilot', false, FAKE_LIMITS)
  const added = accounts.filter((entry) => entry.key === 'github' && state.account.accounts.every((own) => own.key !== entry.key))
  const onCopilot = { provider: 'copilot', key: 'github' }
  const name = 'OpenCode | deepseek-v4.1-flash-free-with-a-long-suffix'
  const moved: RunProfile = { id: 'moved', name, provider: 'opencode', model: 'openrouter/vendor/deepseek-v4.1-flash-free-with-a-long-suffix', effort: null, window: null, prompt: null }
  return {
    ...state,
    account: { ...state.account, accounts: [...state.account.accounts, ...added] },
    runs: {
      ...state.runs,
      ABC: {
        ...state.runs.ABC,
        'ABC-8': taskRun({ profile: 'deep', account: onCopilot }),
        'ABC-9': taskRun({ provider: 'claude', model: 'claude-opus-5-5', effort: 'high', account: onCopilot }),
        'ABC-19': taskRun({ profile: 'sol', account: onCopilot }),
      },
    },
    config: { ...state.config, profiles: [...state.config.profiles, moved, { ...moved, id: 'moved-2', name: `${name} · 300k`, window: 300_000 }] },
  }
}

/** The row's name in the agent, "the latest" already a version. */
const namedIn = (row: ModelRow, agent: string): string | undefined => {
  const version = row.latest === undefined || agent === 'claude' ? row : LINKED[LINKED.indexOf(row) + 1]!
  return version.names.find((name) => name.provider === agent)?.model
}

function checked(state: EvenKeelState, body: Record<string, unknown>): { profile: RunProfile; warning: Notice | null } {
  const { profiles } = state.config
  const id = typeof body.id === 'string' ? body.id : null
  const name = profileNameOf(body.name, profiles.filter((each) => each.id !== id))
  const fields = profileFieldsOf(body)
  const { provider, model, effort, window } = fields
  const row = rowOf(provider, model)
  if (effort !== null && row !== undefined && row.efforts?.includes(effort) === false) throw fail('profile.noEffort', { effort, model: model!, known: row.efforts })
  if (model !== null && window !== null && window > CONTEXT) throw fail('profile.windowOver', { window, context: CONTEXT, model })
  const account = state.account.accounts.find((entry) => entry.agent === provider)
  const known = account === undefined ? null : fakeModels(state.account, account.key)
  const listed = model === null || provider === null || known === null || row !== undefined || known.models.includes(model)
  const agent = provider === null ? '' : runLabelText({ provider, model: null })
  if (!listed && known.complete) throw fail('profile.noModel', { model, agent, known: known.models })
  return { profile: { id: id ?? `profile-${Date.now()}`, name, ...fields }, warning: listed ? null : noticeOf(fail('profile.modelUnlisted', { model, agent, known: known.models })) }
}

function routes(state: EvenKeelState, { provider, model, effort }: { provider?: unknown; model?: unknown; effort?: unknown }): ModelRoute[] {
  if (typeof provider !== 'string') return []
  const row = typeof model === 'string' ? rowOf(provider, model) : undefined
  const takes = typeof effort !== 'string' || row?.efforts?.includes(effort) !== false
  return state.account.accounts.flatMap((entry) => {
    const own = entry.agent === provider
    if (typeof model !== 'string') return own ? [{ account: entry.key, has: true, model: null, effort: true }] : []
    const name = row === undefined ? (own ? model : undefined) : namedIn(row, entry.agent)
    return [{ account: entry.key, has: name !== undefined, model: name ?? null, effort: takes }]
  })
}

/** `launch/check`: what saving the draft would say, and where it would run. */
export function fakeLaunchCheck(state: EvenKeelState, body: Record<string, unknown>): LaunchDraftCheck {
  try {
    return { problem: null, warning: checked(state, body).warning, routes: routes(state, body) }
  } catch (error) {
    return { problem: noticeOf(error), warning: null, routes: routes(state, body) }
  }
}

/** `launch/save`: the state with the profile in it, and the answer. */
export function fakeLaunchSave(state: EvenKeelState, body: Record<string, unknown>): { state: EvenKeelState; answer: { id: string; warning: Notice | null } } {
  const { profile, warning } = checked(state, body)
  const { profiles } = state.config
  const kept = profiles.some((each) => each.id === profile.id) ? profiles.map((each) => (each.id === profile.id ? profile : each)) : [...profiles, profile]
  return { state: { ...state, config: { ...state.config, profiles: kept } }, answer: { id: profile.id, warning } }
}

/** `launch/remove`: the profile gone, every level on it moved to `by` or back to the level above. */
export function fakeLaunchCommand(state: EvenKeelState, name: string, body: Record<string, unknown>): EvenKeelState | null {
  if (name !== 'launch/remove') return null
  const by = typeof body.by === 'string' ? body.by : null
  const moved = <T extends { profile: string | null }>(level: T): T => (level.profile === body.id ? { ...level, profile: by } : level)
  const each = <T, U>(record: Record<string, T>, change: (value: T) => U) => Object.fromEntries(Object.entries(record).map(([key, value]) => [key, change(value)]))
  const { shared, projects, profiles } = state.config
  return {
    ...state,
    runs: each(state.runs, (runs) => each(runs, (run: TaskRun) => taskRun(moved(run)))),
    ...(state.runLevels !== undefined && { runLevels: changedRunLevels(state.runLevels, moved) }),
    config: { ...state.config, shared: moved(shared), projects: each(projects, moved), profiles: profiles.filter((profile) => profile.id !== body.id) },
  }
}
