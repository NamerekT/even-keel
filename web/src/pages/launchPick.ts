import type { AccountEntry, AccountView } from '../../../src/account/model.js'
import { NO_NAMES, type ModelNames } from '../../../src/agent/models-dev.js'
import { runChoice, type RunSettings } from '../../../src/sessions/launch.js'
import { NO_PROFILE, overProfile, profileOf, type RunProfile } from '../../../src/sessions/profiles.js'
import type { RunAccount, TaskRun } from '../../../src/sessions/runs.js'
import type { EvenKeelState, ProjectForm, SharedForm } from '../../../src/state.js'
import { limitedUntil } from '../account-state.js'
import { copilotFree } from '../../../src/opencode/support.js'

/** A level's own launch choice: each part `null` — as the level above says. */
export interface LaunchChoice {
  profile: string | null
  account: RunAccount | null
}

/** What sessions of a level run on, as `runSettings` of `src/config.ts` reads it from the config: here from the forms the page holds. */
export function launchSettings(
  profiles: readonly RunProfile[],
  shared: Pick<SharedForm, 'provider' | 'accounts' | 'profile'>,
  own?: Pick<ProjectForm, 'provider' | 'accounts' | 'profile'>,
): RunSettings {
  return {
    provider: own?.provider ?? shared.provider,
    accounts: { ...shared.accounts, ...own?.accounts },
    profile: overProfile(profileOf(profiles, own?.profile), overProfile(profileOf(profiles, shared.profile), NO_PROFILE)),
    chosen: own?.profile ?? shared.profile,
    profiles,
  }
}

export interface PickRow {
  account: RunAccount
  entry: AccountEntry
  /** When its spent limit comes back; `null` — there is some left. */
  limit: string | null
  /** Signed out. */
  out: boolean
  /** Copilot's free plan, which chain sessions do not run on. */
  free: boolean
}

export interface PickGroup {
  profile: RunProfile
  /** The agent whose accounts run it by the model as written; `null` — any: neither it nor the level above names a model. */
  agent: string | null
  rows: PickRow[]
}

/**
 * The picker's list: each profile with the accounts of its agent, else of `above`, the agent the level above names the
 * model of; after them the accounts of other agents its model has a name in (`names`, BTN-2105).
 */
export function pickGroups(profiles: readonly RunProfile[], view: AccountView | null | undefined, above: string | null, now: Date, names: ModelNames = NO_NAMES): PickGroup[] {
  return profiles.map((profile) => {
    const agent = profile.provider ?? above
    const all = (view?.accounts ?? []).filter((entry) => !entry.removing)
    const { provider, model } = profile
    const linked = provider === null || model === null ? [] : all.filter((entry) => entry.agent !== provider && names.nameOn({ provider, model }, { provider: entry.agent, key: entry.key }) !== null)
    const entries = [...all.filter((entry) => agent === null || entry.agent === agent), ...linked]
    return {
      profile,
      agent,
      rows: entries.map((entry) => ({
        account: { provider: entry.agent, key: entry.key },
        entry,
        limit: limitedUntil(entry, now),
        out: entry.needsLogin === true || entry.status?.loggedIn === false,
        free: copilotFree(entry),
      })),
    }
  })
}

/** The value of a profile on an account in the list; `null` for the profile — the one the field shows has none. */
export const pickValue = (profile: string | null, account: RunAccount): string => JSON.stringify([profile, account.provider, account.key])

export function pickOf(value: string): { profile: string | null; account: RunAccount } {
  const [profile, provider, key] = JSON.parse(value) as [string | null, string, string]
  return { profile, account: { provider, key } }
}

/** A pick as the level keeps it: what the level above says already is not its own, so a change there reaches it. */
export function ownChoice(picked: { profile: string | null; account: RunAccount }, above: RunSettings): LaunchChoice {
  const same = picked.account.provider === above.provider && picked.account.key === above.accounts[above.provider]
  return { profile: picked.profile === above.chosen ? null : picked.profile, account: same ? null : picked.account }
}

/** Why no session starts on the choice now, as far as the page knows: the same order the chain holds a task by. */
export type LaunchWait = { provider: string; account: string } & ({ why: 'agent'; agent: string } | { why: 'account' } | { why: 'limit'; until: string })

export function waitOf(run: TaskRun | undefined, settings: RunSettings, view: AccountView | null | undefined, now: Date, names: ModelNames = NO_NAMES): LaunchWait | null {
  if (view == null) return null
  const entryOf = (provider: string, key: string) => view.accounts.find((entry) => entry.agent === provider && entry.key === key)
  const { provider, account, mismatch } = runChoice(run, settings, (agent, key) => entryOf(agent, key) !== undefined, names)
  if (mismatch?.kind === 'agent') return { why: 'agent', agent: mismatch.agent, provider, account }
  if (mismatch !== undefined) return { why: 'account', provider, account }
  const until = limitedUntil(entryOf(provider, account)!, now)
  return until === null ? null : { why: 'limit', provider, account, until }
}

/** The profile by default once the agent by default is `provider`: the chosen one where that agent runs it, else the agent's first. */
export function profileForAgent(profiles: readonly RunProfile[], chosen: string | null, provider: string): string | null {
  const agent = profileOf(profiles, chosen)?.provider ?? null
  return agent === null || agent === provider ? chosen : (profiles.find((each) => each.provider === provider)?.id ?? null)
}

export interface ProfilePlaces {
  /** It is the launch by default. */
  shared: boolean
  /** The projects, by id, that name it themselves. */
  projects: string[]
  /** The tasks, by key, that name it themselves. */
  tasks: string[]
}

/** Where the profile is chosen: a level that only inherits it is not counted. */
export function profilePlaces(id: string, state: Pick<EvenKeelState, 'config' | 'runs' | 'projects'>): ProfilePlaces {
  return {
    shared: state.config.shared.profile === id,
    projects: state.projects.filter((project) => state.config.projects[project]?.profile === id),
    tasks: Object.values(state.runs).flatMap((runs) => Object.entries(runs).flatMap(([task, run]) => (run.profile === id ? [task] : []))),
  }
}

export const placesOf = (places: ProfilePlaces): number => Number(places.shared) + places.projects.length + places.tasks.length
