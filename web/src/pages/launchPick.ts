import type { AccountEntry, AccountView } from '../../../src/account/model.js'
import { NO_NAMES, type ModelNames } from '../../../src/agent/models-dev.js'
import { launchLevel, runChoice, settingsOver, type LaunchLevel, type RunSettings } from '../../../src/sessions/launch.js'
import { profileOf, type RunProfile } from '../../../src/sessions/profiles.js'
import type { RunAccount, RunLevel, RunLevels, TaskRun } from '../../../src/sessions/runs.js'
import type { EvenKeelState, ProjectForm, SharedForm } from '../../../src/state.js'
import { limitedUntil } from '../account-state.js'
import { copilotFree } from '../../../src/opencode/support.js'

/** A level's own launch choice: each part `null` — as the level above says. */
export interface LaunchChoice {
  profile: string | null
  account: RunAccount | null
}

type SharedLaunch = Pick<SharedForm, 'provider' | 'accounts' | 'profile'>
type ProjectLaunch = Pick<ProjectForm, 'provider' | 'accounts' | 'profile'>

/**
 * What sessions of a level run on, as `runSettings` of `src/config.ts` reads it from the config: here from the forms the
 * page holds. `levels` — on a machine elsewhere, its own two (BTN-2106).
 */
export const launchSettings = (profiles: readonly RunProfile[], shared: SharedLaunch, own?: ProjectLaunch, levels: RunLevels = {}): RunSettings =>
  settingsOver(profiles, [shared, launchLevel(levels.machine), own, launchLevel(levels.project)])

/** A level a project's launch on a machine comes from, when the project there has none of its own. */
export type LaunchSource = 'shared' | 'machine' | 'project'

/** The levels the profile and the account come from, each its own (BTN-2106); no profile anywhere is the shared settings'. */
export function launchSources(shared: SharedLaunch, own?: ProjectLaunch, machine?: RunLevel): Record<'profile' | 'account', LaunchSource> {
  const levels: [LaunchSource, LaunchLevel | undefined][] = [['shared', shared], ['machine', launchLevel(machine)], ['project', own]]
  const { provider } = settingsOver([], levels.map(([, level]) => level))
  return {
    profile: levels.findLast(([, level]) => level?.profile != null)?.[0] ?? 'shared',
    account: levels.findLast(([, level]) => level?.accounts?.[provider] !== undefined)?.[0] ?? 'shared',
  }
}

/** A mark of the field: the level its value comes from; `part` — the half it says it of, `null` where one level has both. */
export interface LaunchMark {
  from: LaunchSource | 'own'
  part: 'profile' | 'account' | null
}

/** Where a machine's launch comes from (BTN-2106): what the level itself says is its own, the rest by `launchSources`. */
export function launchMarks(choice: LaunchChoice, sources: Record<'profile' | 'account', LaunchSource>): LaunchMark[] {
  const profile = choice.profile === null ? sources.profile : 'own'
  const account = choice.account === null ? sources.account : 'own'
  return profile === account ? [{ from: profile, part: null }] : [{ from: profile, part: 'profile' }, { from: account, part: 'account' }]
}

/** `RunSettings.varies` as the page knows it: some machine has a level of its own under the project's, `null` — under the shared one. */
export const variedLevels = (levels: EvenKeelState['runLevels'], project: string | null): Pick<RunSettings, 'varies'> =>
  Object.values(levels ?? {}).some((each) => each.own !== undefined || (project !== null && each.projects[project] !== undefined)) ? { varies: true } : {}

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

/**
 * A pick as the level keeps it: what the level above says already is not its own, so a change there reaches it — unless a
 * machine's level would come in between (`varies`).
 */
export function ownChoice(picked: LaunchChoice, above: RunSettings): LaunchChoice {
  if (above.varies === true) return picked
  const same = picked.account?.provider === above.provider && picked.account.key === above.accounts[above.provider]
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
  /** The machines elsewhere, by id, that name it themselves: for all their projects (`null`) or for one (BTN-2106). */
  machines: { machine: string; project: string | null }[]
  /** The tasks, by key, that name it themselves. */
  tasks: string[]
}

/** Where the profile is chosen: a level that only inherits it is not counted. */
export function profilePlaces(id: string, state: Pick<EvenKeelState, 'config' | 'runs' | 'runLevels' | 'projects'>): ProfilePlaces {
  return {
    shared: state.config.shared.profile === id,
    projects: state.projects.filter((project) => state.config.projects[project]?.profile === id),
    machines: Object.entries(state.runLevels ?? {}).flatMap(([machine, { own, projects }]) => [
      ...(own?.profile === id ? [{ machine, project: null }] : []),
      ...Object.entries(projects).flatMap(([project, level]) => (level.profile === id ? [{ machine, project }] : [])),
    ]),
    tasks: Object.values(state.runs).flatMap((runs) => Object.entries(runs).flatMap(([task, run]) => (run.profile === id ? [task] : []))),
  }
}

export const placesOf = (places: ProfilePlaces): number => Number(places.shared) + places.projects.length + places.machines.length + places.tasks.length
