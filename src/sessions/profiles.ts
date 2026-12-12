import { EFFORTS, isProvider, PROVIDERS } from '../agent/providers.js'
import { fail } from '../notice/notice.js'
import { placeholderIn } from './prompt.js'

/** How a session runs (BTN-2104). A `null` field is left to the level above, by `overProfile`. */
export interface ProfileFields {
  /**
   * The agent whose name for the model `model` is, one of `PROVIDERS`: an account of another agent runs the same model by
   * its own name for it (`ModelNames`), where it has one.
   */
  provider: string | null
  /** As the CLI takes it, or the latest of a family (`latest:gpt-sol`); `null` with a provider — that CLI's default. */
  model: string | null
  /** One of `EFFORTS`. */
  effort: string | null
  /** The context window of a chain session in tokens: compaction fires by it. */
  window: number | null
  /** Appended to the prompt of every new session. */
  prompt: string | null
}

/** A named launch profile of the shared settings, chosen by its id on any level. */
export interface RunProfile extends ProfileFields {
  id: string
  name: string
}

export const PROFILE_FIELDS = ['provider', 'model', 'effort', 'window', 'prompt'] as const
export const NO_PROFILE: Readonly<ProfileFields> = Object.freeze({ provider: null, model: null, effort: null, window: null, prompt: null })
export const MAX_PROFILE_NAME = 60

export const profileFields = (from: ProfileFields): ProfileFields => ({ provider: from.provider, model: from.model, effort: from.effort, window: from.window, prompt: from.prompt })

export const isEmptyProfile = (fields: ProfileFields): boolean => PROFILE_FIELDS.every((field) => fields[field] === null)

export const sameProfile = (one: ProfileFields, other: ProfileFields): boolean => PROFILE_FIELDS.every((field) => one[field] === other[field])

/**
 * The profile of a level over what the levels above it end up with. The model and the effort come from above where the
 * level has none; the window and the prompt only where it names no model either: they were written for the model they
 * stand by, so a level's own model without them runs on its own window and with no prompt.
 */
export function overProfile(own: ProfileFields | undefined, above: ProfileFields): ProfileFields {
  if (own === undefined) return above
  const effort = own.effort ?? above.effort
  if (own.provider !== null) return { provider: own.provider, model: own.model, effort, window: own.window, prompt: own.prompt }
  return { provider: above.provider, model: above.model, effort, window: own.window ?? above.window, prompt: own.prompt ?? above.prompt }
}

export function profileOf(profiles: readonly RunProfile[], id: string | null | undefined): RunProfile | undefined {
  return id === null || id === undefined ? undefined : profiles.find((each) => each.id === id)
}

const sameName = (one: string, other: string) => one.trim().toLowerCase() === other.trim().toLowerCase()

export function profileNamed(profiles: readonly RunProfile[], name: string): RunProfile | undefined {
  return profiles.find((each) => sameName(each.name, name))
}

const blank = (value: unknown): boolean => value === undefined || value === null || (typeof value === 'string' && value.trim() === '')

function textOf(raw: Record<string, unknown>, field: string): string | null {
  const value = raw[field]
  if (blank(value)) return null
  if (typeof value !== 'string') throw fail('request.required', { field })
  return value.trim()
}

/**
 * The fields of a profile as a page command, a tasks server call or the stored settings name them, checked and
 * normalized; what only the accounts know (the model, its context) is `checkModel`'s.
 */
export function profileFieldsOf(raw: Record<string, unknown>): ProfileFields {
  const provider = textOf(raw, 'provider')?.toLowerCase() ?? null
  const model = textOf(raw, 'model')
  const effort = textOf(raw, 'effort')?.toLowerCase() ?? null
  const prompt = textOf(raw, 'prompt')
  if (provider !== null && !isProvider(provider)) throw fail('run.unknownProvider', { provider, known: [...PROVIDERS] })
  if (model !== null && provider === null) throw fail('run.modelWithoutProvider', { model })
  if (effort !== null) {
    const known = provider === null ? [...new Set(Object.values(EFFORTS).flat())] : (EFFORTS[provider] ?? [])
    if (!known.includes(effort)) throw fail('run.unknownEffort', { effort, provider: provider ?? '', known: [...known] })
  }
  const window = raw.window ?? null
  if (window !== null && (typeof window !== 'number' || !Number.isSafeInteger(window) || window <= 0)) throw fail('profile.window', { value: String(JSON.stringify(window)) })
  const placeholder = prompt === null ? null : placeholderIn(prompt)
  if (placeholder !== null) throw fail('profile.placeholder', { placeholder })
  return { provider, model, effort, window, prompt }
}

/** The profiles of the shared settings checked: every id and name there is once. */
export function profilesOf(raw: unknown): RunProfile[] {
  if (!Array.isArray(raw)) throw fail('config.profiles', {})
  const found: RunProfile[] = []
  for (const each of raw as unknown[]) {
    if (typeof each !== 'object' || each === null || Array.isArray(each)) throw fail('config.profiles', {})
    const fields = each as Record<string, unknown>
    if (typeof fields.id !== 'string' || fields.id.trim() === '' || found.some((other) => other.id === fields.id)) throw fail('config.profiles', {})
    found.push({ id: fields.id, name: profileNameOf(fields.name, found), ...profileFieldsOf(fields) })
  }
  return found
}

/** A profile's name, trimmed: not blank, not too long, no other profile's. */
export function profileNameOf(raw: unknown, others: readonly RunProfile[]): string {
  const name = typeof raw === 'string' ? raw.trim() : ''
  if (name === '' || name.length > MAX_PROFILE_NAME) throw fail('profile.name', { limit: MAX_PROFILE_NAME })
  if (profileNamed(others, name) !== undefined) throw fail('profile.nameTaken', { name })
  return name
}

/** A name no profile has: the wanted one, then with 2, 3 … after it. */
export function freeName(profiles: readonly Pick<RunProfile, 'name'>[], wanted: string): string {
  const taken = (name: string) => profiles.some((each) => sameName(each.name, name))
  const base = wanted.slice(0, MAX_PROFILE_NAME)
  if (!taken(base)) return base
  for (let count = 2; ; count++) {
    const name = `${wanted.slice(0, MAX_PROFILE_NAME - 4)} ${count}`
    if (!taken(name)) return name
  }
}
