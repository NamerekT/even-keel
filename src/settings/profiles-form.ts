import { randomUUID } from 'node:crypto'
import { isPlainObject, parseConfig, runSettings } from '../config.js'
import { fail } from '../notice/notice.js'
import { freeName, NO_PROFILE, overProfile, profileOf, profilesOf, type RunProfile } from '../sessions/profiles.js'
import { DEFAULT_MODELS } from './defaults.js'
import { runLabelText } from '../tracker/model.js'

type Raw = Record<string, unknown>

const rawOf = (raw: unknown): Raw => (isPlainObject(raw) ? raw : {})
export const rawProfiles = (raw: unknown): RunProfile[] => profilesOf(rawOf(raw).profiles ?? [])

/** The raw config with the profile in place of the one with its id, or added last. */
export function withProfile(raw: unknown, profile: RunProfile): Raw {
  const profiles = rawProfiles(raw)
  const known = profiles.some((each) => each.id === profile.id)
  return { ...rawOf(raw), profiles: known ? profiles.map((each) => (each.id === profile.id ? profile : each)) : [...profiles, profile] }
}

/**
 * The raw config without the profile: every level on it goes to `by`, `null` — to what the level above says. A level
 * that would end up on a profile of another agent than its account's gets that agent's shared account with it.
 */
export function withoutProfile(raw: unknown, id: string, by: string | null): Raw {
  const profiles = rawProfiles(raw)
  if (profileOf(profiles, id) === undefined) throw fail('profile.unknown', { name: id, known: profiles.map((each) => each.name) })
  const left = profiles.filter((each) => each.id !== id)
  if (by !== null && profileOf(left, by) === undefined) throw fail('profile.unknown', { name: by, known: left.map((each) => each.name) })
  const config = parseConfig(raw)
  const shared: Raw = { ...rawOf(raw), profiles: left }
  let provider = config.provider
  let hub = profileOf(left, config.profile)
  if (config.profile === id) {
    hub = profileOf(left, by)
    shared.profile = by
    const agent = hub?.provider ?? null
    if (agent !== null && agent !== provider && config.accounts[agent] !== undefined) shared.provider = provider = agent
  }
  if (!Array.isArray(shared.projects)) return shared
  const projects = (shared.projects as unknown[]).map((entry) => {
    if (!isPlainObject(entry) || typeof entry.id !== 'string' || runSettings(config, entry.id).chosen !== id) return entry
    const { profile: own, ...rest } = entry
    const chosen = own === id ? by : null
    const next: Raw = chosen === null ? rest : { ...rest, profile: chosen }
    const { provider: agent } = overProfile(profileOf(left, chosen), hub ?? NO_PROFILE)
    const runs = config.settings[entry.id]?.provider ?? provider
    if (agent === null || agent === runs) return next
    const { provider: _provider, accounts: _accounts, ...inherited } = next
    if (agent === provider) return inherited
    const account = config.accounts[agent]
    return account === undefined ? next : { ...inherited, provider: agent, accounts: { [agent]: account } }
  })
  return { ...shared, projects }
}

/** The profiles with one of `provider` among them: a new one on the agent's defaults, named after it, where there is none. */
export function withDefaultProfile(profiles: RunProfile[], provider: string): RunProfile[] {
  if (profiles.some((each) => each.provider === provider)) return profiles
  return [...profiles, defaultProfile(profiles, provider)]
}

function defaultProfile(others: readonly RunProfile[], provider: string): RunProfile {
  const model = DEFAULT_MODELS[provider] ?? null
  return { ...NO_PROFILE, id: randomUUID(), name: freeName(others, runLabelText({ provider, model })), provider, model }
}

/**
 * A new install's first profiles: one on the default model of each agent found, the shared provider's first and the
 * one sessions run on. A config with profiles stays as it is.
 */
export function starterProfiles(raw: unknown, agents: readonly string[], provider: string): Raw {
  if (rawProfiles(raw).length > 0) return rawOf(raw)
  const profiles = [...new Set([provider, ...agents])].reduce<RunProfile[]>((made, agent) => withDefaultProfile(made, agent), [])
  return { ...rawOf(raw), profiles, profile: profiles[0]!.id }
}
