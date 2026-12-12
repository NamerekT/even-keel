import { fail, noticeOf, type Notice } from '../../../src/notice/notice.js'
import { profileFieldsOf, profileNameOf, type RunProfile } from '../../../src/sessions/profiles.js'
import { taskRun, type TaskRun } from '../../../src/sessions/runs.js'
import type { EvenKeelState } from '../../../src/state.js'
import { fakeModels } from './fakeAccounts.js'

/** The context of the fake's Claude models: a window over it is refused, as the service does. */
const CONTEXT = 1_000_000

function checked(state: EvenKeelState, body: Record<string, unknown>): { profile: RunProfile; warning: Notice | null } {
  const { profiles } = state.config
  const id = typeof body.id === 'string' ? body.id : null
  const name = profileNameOf(body.name, profiles.filter((each) => each.id !== id))
  const fields = profileFieldsOf(body)
  const { provider, model, window } = fields
  if (model !== null && window !== null && window > CONTEXT) throw fail('profile.windowOver', { window, context: CONTEXT, model })
  const account = state.account.accounts.find((entry) => entry.agent === provider)
  const known = account === undefined ? null : fakeModels(state.account, account.key)
  const listed = model === null || provider === null || known === null || known.models.includes(model)
  if (!listed && known.complete) throw fail('profile.noModel', { model, agent: provider, known: known.models })
  return { profile: { id: id ?? `profile-${Date.now()}`, name, ...fields }, warning: listed ? null : noticeOf(fail('profile.modelUnlisted', { model, agent: provider })) }
}

/** `launch/check`: what saving the draft would say. */
export function fakeLaunchCheck(state: EvenKeelState, body: Record<string, unknown>): { problem: Notice | null; warning: Notice | null } {
  try {
    return { problem: null, warning: checked(state, body).warning }
  } catch (error) {
    return { problem: noticeOf(error), warning: null }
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
    config: { ...state.config, shared: moved(shared), projects: each(projects, moved), profiles: profiles.filter((profile) => profile.id !== body.id) },
  }
}
