import { NO_NAMES, type ModelNames, type NamedModel } from '../agent/models-dev.js'
import { DEFAULT_MODELS } from '../settings/defaults.js'
import type { RunLabel } from '../tracker/model.js'
import { NO_PROFILE, overProfile, profileFields, profileOf, sameProfile, type ProfileFields, type RunProfile } from './profiles.js'
import { effortOf, isEmptyRun, patchedRun, taskRun, type RunLevel, type RunPatch, type TaskRun } from './runs.js'

/** What a project's sessions run on, the shared values filled in under its own (`runSettings`). */
export interface RunSettings {
  /** The agent of the account the level runs on. */
  provider: string
  /** The account folder by provider: one per provider, no rotation on a spent limit. */
  accounts: Record<string, string>
  /** The level's launch profile over the shared one (`overProfile`). */
  profile: ProfileFields
  /** The id of the named profile the level is on, its own or the shared one; `null` — none. */
  chosen: string | null
  /** Every profile of the shared settings: a task names one of them by its id. */
  profiles: readonly RunProfile[]
  /**
   * A machine that may take the task has a level of its own between the task and these settings (BTN-2106): what the
   * task names is kept even where it is the same as here, or that machine's level would win over it. Absent — none has.
   */
  varies?: true
}

/** What one level of the settings says of a launch; a part absent or `null` — as the level above says. */
export interface LaunchLevel {
  provider?: string | null
  accounts?: Record<string, string> | null
  profile?: string | null
}

/** A machine's level (BTN-2106) in the shape of the settings' own. */
export const launchLevel = (level: RunLevel | undefined): LaunchLevel => ({
  profile: level?.profile ?? null,
  ...(level?.account != null && { provider: level.account.provider, accounts: { [level.account.provider]: level.account.key } }),
})

/** The levels of a launch one over another, the hub's own first: the profile and the account each from the last one that has it. */
export function settingsOver(profiles: readonly RunProfile[], levels: readonly (LaunchLevel | undefined)[]): RunSettings {
  return {
    provider: levels.findLast((level) => level?.provider != null)?.provider ?? '',
    accounts: Object.assign({}, ...levels.map((level) => level?.accounts)) as Record<string, string>,
    profile: levels.reduce<ProfileFields>((above, level) => overProfile(profileOf(profiles, level?.profile), above), NO_PROFILE),
    chosen: levels.findLast((level) => level?.profile != null)?.profile ?? null,
    profiles,
  }
}

/** Why an account folder does not run the profile: it is another agent's and its model has no name here, or the folder is not there. */
export type LaunchMismatch = { kind: 'agent'; agent: string } | { kind: 'account' }

export interface ModelRefusals {
  /** The model has no name in the account folder, and nothing still to be learned would give it one. */
  rulesOut(want: NamedModel, on: { provider: string; key: string }): boolean
}

/** With no catalogue asked, no model is known to be refused. */
export const NO_REFUSALS: ModelRefusals = { rulesOut: () => false }

/** The account surely starts no session on the profile: the launch's `agent` mismatch, and no waiting would end it. */
export const neverRuns = ({ provider, model }: ProfileFields, on: { provider: string; key: string }, refusals: ModelRefusals): boolean =>
  provider !== null && provider !== on.provider && (model === null || refusals.rulesOut({ provider, model }, on))

export interface RunChoice {
  /** The agent of the account. */
  provider: string
  account: string
  /** `null` — the CLI's own default. */
  model: string | null
  /** The profile's effort, where the agent and the model take that level; `null` — none is passed. */
  effort: string | null
  /** The profile's window in tokens; `null` — the model's own. */
  window: number | null
  /** The profile's prompt, appended to the session's. */
  extra: string | null
  /** Why no session starts on this choice: the task waits (BTN-2104). */
  mismatch?: LaunchMismatch
  /**
   * On a machine, the hub's account folder of `provider` this machine has no folder of the same account for (BTN-1311):
   * `account` is empty then, and no session starts here.
   */
  absent?: string
}

export interface LaunchPlan extends RunChoice {
  prompt: string
}

/** The run's own profile: the one it names, or its unnamed fields; one it names that is gone is none. */
export function runProfile(run: TaskRun | undefined, profiles: readonly RunProfile[]): ProfileFields | undefined {
  if (run === undefined) return undefined
  return run.profile === null ? profileFields(run) : profileOf(profiles, run.profile)
}

/**
 * What a new session of the task runs on: the profile and the account, each from the first level that has one — the
 * task's run (`TaskRuns`), the project, Even Keel. A handover keeps the choice: it is the task's and the project's, not
 * the previous session's. The profile names its model as one agent does; an account of another agent runs the same model
 * by its own name (`names`, BTN-2105). One with no such model, or an account that is not there, is a `mismatch`: nothing
 * runs in its place.
 */
export function runChoice(run: TaskRun | undefined, settings: RunSettings, hasAccount: (provider: string, account: string) => boolean, names: ModelNames = NO_NAMES): RunChoice {
  const profile = overProfile(runProfile(run, settings.profiles), settings.profile)
  const provider = run?.account?.provider ?? settings.provider
  const account = run?.account?.key ?? settings.accounts[provider] ?? ''
  const name = nameOf(profile, { provider, key: account }, names)
  const mismatch: LaunchMismatch | undefined =
    profile.provider !== null && profile.provider !== provider && name === null ? { kind: 'agent', agent: profile.provider }
    : account === '' || !hasAccount(provider, account) ? { kind: 'account' }
    : undefined
  const model = name ?? profile.model ?? DEFAULT_MODELS[provider] ?? null
  const effort = effortOf(profile.effort, provider)
  return {
    provider,
    account,
    model,
    effort: effort === null || model === null || names.takes({ provider, model }, effort) ? effort : null,
    window: profile.window,
    extra: profile.prompt,
    ...(mismatch !== undefined && { mismatch }),
  }
}

const nameOf = ({ provider, model }: ProfileFields, on: { provider: string; key: string }, names: ModelNames): string | null =>
  provider === null || model === null ? null : names.nameOn({ provider, model }, on)

/**
 * What a new session of the task is set to run on, as one string to compare (BTN-2734): the account and the profile's
 * fields as written, before any model name or effort is resolved, which a catalogue read later would change.
 */
export function launchSignature(run: TaskRun | undefined, settings: RunSettings): string {
  const { provider, model, effort, window, prompt } = overProfile(runProfile(run, settings.profiles), settings.profile)
  const agent = run?.account?.provider ?? settings.provider
  return JSON.stringify([agent, run?.account?.key ?? settings.accounts[agent] ?? '', provider, model, effort, window, prompt])
}

/**
 * The run as it is kept (BTN-2104). Where it ends up on another agent than its account's and the change named no
 * account (`accountNamed`), that agent's account of the settings goes with it; unless the change named only a profile
 * or no agent (`agentNamed`) and the account runs its model by another name (BTN-2105). What is the same as the project says is
 * not kept, so a change of the project reaches the task — unless a machine has a level of its own (`varies`).
 */
export function keptRun(run: TaskRun | null, settings: RunSettings, accountNamed: boolean, names: ModelNames = NO_NAMES, agentNamed = run?.provider !== null): TaskRun | null {
  if (run === null) return null
  const profile = overProfile(runProfile(run, settings.profiles), settings.profile)
  const { provider } = profile
  const on = run.account ?? { provider: settings.provider, key: settings.accounts[settings.provider] ?? '' }
  const fits = provider === null || provider === on.provider || (!agentNamed && nameOf(profile, on, names) !== null)
  const key = provider === null ? undefined : settings.accounts[provider]
  let account = fits || accountNamed ? run.account : provider === settings.provider || key === undefined ? null : { provider: provider!, key }
  if (settings.varies !== true && account !== null && account.provider === settings.provider && account.key === settings.accounts[settings.provider]) account = null
  const own = runProfile(run, settings.profiles)!
  const inherited = settings.varies === true ? false : run.profile === null ? sameProfile(overProfile(own, settings.profile), settings.profile) : run.profile === settings.chosen
  const kept: TaskRun = { ...run, account, ...(inherited && { ...NO_PROFILE, profile: null }) }
  return isEmptyRun(kept) ? null : kept
}

/** The run of a task after a change of some of its parts, checked and as it is kept. */
export const changedRun = (current: TaskRun | undefined, patch: RunPatch, settings: RunSettings, names: ModelNames = NO_NAMES): TaskRun | null =>
  keptRun(patchedRun(current, patch, settings.profiles), settings, patch.account != null, names, patch.provider != null)

/**
 * The run of a run label a tracker still had at the update (`TaskRuns.importLabels`). The label named only the agent and
 * maybe its model: the rest comes from the settings' profile of that model, the level's own first, as the label launched.
 */
export function runOfLabel({ provider, model }: RunLabel, settings: RunSettings): TaskRun | null {
  const like = [settings.profile, ...settings.profiles].find((each) => each.provider === provider && (model === null || each.model === model))
  return keptRun(taskRun({ provider, model: model ?? like?.model ?? null, window: like?.window ?? null, prompt: like?.prompt ?? null }), settings, false)
}

export function launchPlan(run: TaskRun | undefined, prompt: string, settings: RunSettings, hasAccount: (provider: string, account: string) => boolean, names: ModelNames = NO_NAMES): LaunchPlan {
  return planOf(runChoice(run, settings, hasAccount, names), prompt)
}

export const planOf = (choice: RunChoice, prompt: string): LaunchPlan => ({ ...choice, prompt: choice.extra === null ? prompt : `${prompt}\n\n${choice.extra}` })

/** The settings of a level on one agent and account with no profile: the demo's, the tests'. */
export const plainRun = (provider: string, account: string, profile: Partial<ProfileFields> = {}): RunSettings => ({ provider, accounts: { [provider]: account }, profile: { ...NO_PROFILE, ...profile }, chosen: null, profiles: [] })
