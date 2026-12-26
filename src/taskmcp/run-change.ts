import { sameModel, type ModelNames } from '../agent/models-dev.js'
import { englishOf, NoticeError, type Notice } from '../notice/notice.js'
import type { LaunchProfilesControl } from '../service/launch-profiles.js'
import { changedRun, runChoice, runProfile, type RunSettings } from '../sessions/launch.js'
import { isEmptyProfile, PROFILE_FIELDS, profileFields, profileFieldsOf, profileNamed, sameProfile, type ProfileFields, type RunProfile } from '../sessions/profiles.js'
import { profileText, type RunAccount, type RunPatch, type TaskRun } from '../sessions/runs.js'
import { EditRefused } from '../tracker/editor.js'
import { noMachineLine, pinnedPatch, type PoolMachine } from './run-machines.js'

/** The `run` of a call as the agent sent it: the profile, the account and the machines by their names. */
export interface RunAsk extends Partial<ProfileFields> {
  profile?: string | null
  account?: string | null
  machines?: string[] | null
  /** Keep the fields as a new launch profile of this name and put the task on it. */
  saveAs?: string
}

/** An account folder as a call may name it: by its key or by the name the page shows. */
export interface NamedAccount extends RunAccount {
  name: string
}

export interface RunChangeDeps {
  runSettings(project: string): RunSettings
  /** What a profile's model is called in the accounts; absent — each agent has its own names only (tests). */
  modelNames?: ModelNames
  /** The launch profiles' own check and save, the page's too; absent — fields go unchecked and none is saved (tests). */
  launchProfiles?: Pick<LaunchProfilesControl, 'check' | 'save' | 'warningOf'>
  /** The hub's account folders; absent — none is known by name (tests). */
  accounts?(): NamedAccount[]
  poolMachines?(project: string): PoolMachine[]
}

const same = (one: string, other: string) => one.trim().toLowerCase() === other.trim().toLowerCase()

/**
 * A `run` of a call with its names resolved and checked (BTN-2104), nothing written yet: `after` gives the run of each
 * task it goes to and saves the new profile, once, before the first.
 */
export class RunChange {
  private constructor(
    private readonly deps: RunChangeDeps,
    private readonly project: string,
    private patch: RunPatch,
    private draft: (ProfileFields & { name: string }) | null,
    /** The launch profiles of the model, where the call names nothing else of a profile. */
    private readonly ofModel: readonly RunProfile[] = [],
  ) {}

  static async planned(deps: RunChangeDeps, project: string, ask: RunAsk): Promise<RunChange> {
    const { profile, account, saveAs, machines, ...fields } = ask
    const named = PROFILE_FIELDS.some((field) => fields[field] != null)
    if (profile != null && named) throw new EditRefused('"run" takes either "profile" or the fields of one, not both')
    if (saveAs !== undefined && !named) throw new EditRefused('"saveAs" keeps the fields of the same "run" as a new launch profile: name its model, effort, window or prompt')
    const pinned = pinnedPatch(machines === undefined ? {} : { machines }, deps.poolMachines?.(project) ?? [])
    const patch: RunPatch = {
      ...fields,
      ...pinned,
      ...(profile !== undefined && { profile: profile === null ? null : profileId(deps, project, profile) }),
      ...(account !== undefined && { account: account === null ? null : accountNamed(deps.accounts?.() ?? [], account) }),
    }
    const rest: RunPatch = { ...pinned, ...('account' in patch && { account: patch.account ?? null }) }
    if (saveAs === undefined) {
      const found = profilesOfModel(deps.runSettings(project).profiles, fields)
      return new RunChange(deps, project, found.length === 1 ? { ...rest, profile: found[0]!.id } : patch, null, found)
    }
    const own = profileFieldsOf(fields as Record<string, unknown>)
    // A repeated call finds the profile it saved before: it is the same one, not a name taken.
    const kept = profileNamed(deps.runSettings(project).profiles, saveAs)
    if (kept !== undefined && sameProfile(kept, own)) return new RunChange(deps, project, { ...rest, profile: kept.id }, null)
    if (deps.launchProfiles === undefined) throw new EditRefused('launch profiles are not kept here')
    const draft = { name: saveAs, ...own }
    const { problem } = await deps.launchProfiles.check({ ...draft })
    if (problem !== null) throw new NoticeError(problem)
    return new RunChange(deps, project, rest, draft)
  }

  /** Checks the run of a task that has none yet, for a batch: nothing is created when its fields are refused. */
  async checkNew(): Promise<void> {
    if (this.draft === null) await this.checked(undefined, this.runAfter(undefined))
  }

  /** The run of a task after the change, `current` — before it, with what the answer should say of it. */
  async after(current: TaskRun | undefined): Promise<{ run: TaskRun | null; notes: string[] }> {
    const notes: string[] = []
    if (this.draft !== null) {
      const { id, warning } = await this.deps.launchProfiles!.save({ ...this.draft })
      notes.push(`launch profile "${this.draft.name}" saved`, ...(warning === null ? [] : [`warning: ${englishOf(warning)}`]))
      this.patch = { ...this.patch, profile: id }
      this.draft = null
    }
    const run = this.runAfter(current)
    const warning = await this.checked(current, run)
    const noMachine = this.patch.machines == null ? null : noMachineLine(run, this.deps.poolMachines?.(this.project) ?? [])
    return { run, notes: [...notes, ...(warning === null ? [] : [`warning: ${englishOf(warning)}`]), ...this.waits(run), ...(noMachine === null ? [] : [noMachine])] }
  }

  /** What the answer says of the profiles a run of only a model has: the one it took, or how to take one of several. */
  modelNote(key: string): string[] {
    const [first, ...others] = this.ofModel
    if (first === undefined) return []
    const model = profileText({ ...first, effort: null })
    if (others.length === 0) return [`launch profile "${first.name}" taken: the only one of ${model}`]
    return [`launch profiles of ${model}: ${this.ofModel.map((each) => `"${each.name}"`).join(', ')}; to take one: task_update("${key}", run: {profile: "${first.name}"})`]
  }

  private runAfter(current: TaskRun | undefined): TaskRun | null {
    return changedRun(current, this.patch, this.deps.runSettings(this.project), this.deps.modelNames)
  }

  /**
   * The fields the task keeps for itself against the accounts. A model no account has is not refused here: the answer
   * warns of it (`missingModelLine`, BTN-2042) and the agent fixes one word instead of resending the call. Returns the
   * warning of a model no list has; `null` — nothing to say.
   */
  private async checked(current: TaskRun | undefined, run: TaskRun | null): Promise<Notice | null> {
    if (run === null || run.profile !== null || isEmptyProfile(run)) return null
    const before = runProfile(current, this.deps.runSettings(this.project).profiles)
    try {
      return (await this.deps.launchProfiles?.warningOf(profileFields(run), before)) ?? null
    } catch (error) {
      if (!(error instanceof NoticeError) || error.notice.code !== 'profile.noModel') throw error
      return null
    }
  }

  /** The warning of a run no session starts on: its profile and its account do not go together. */
  private waits(run: TaskRun | null): string[] {
    const accounts = this.deps.accounts?.()
    if (run === null || accounts === undefined) return []
    const choice = runChoice(run, this.deps.runSettings(this.project), (provider, key) => accounts.some((each) => each.provider === provider && each.key === key), this.deps.modelNames)
    if (choice.mismatch === undefined) return []
    const agent = (provider: string) => profileText({ provider, model: null, effort: null })
    if (choice.mismatch.kind === 'account') return [`warning: the task will wait: ${choice.account === '' ? `no ${agent(choice.provider)} account is chosen` : `there is no ${agent(choice.provider)} account ${choice.account}`}; name an "account"`]
    return [`warning: the task will wait: its profile runs on ${agent(choice.mismatch.agent)}, its account ${choice.account} is ${agent(choice.provider)}'s; name a profile and an "account" of one agent`]
  }
}

/** The profiles of the model `fields` name; none when they name anything else of a profile: that is a run of its own. */
function profilesOfModel(profiles: readonly RunProfile[], { provider, model, effort, window, prompt }: Partial<ProfileFields>): RunProfile[] {
  if (provider == null || model == null || effort != null || window != null || prompt != null) return []
  const want = { provider: provider.trim().toLowerCase(), model }
  return profiles.filter((each) => each.provider !== null && each.model !== null && sameModel({ provider: each.provider, model: each.model }, want))
}

function profileId(deps: RunChangeDeps, project: string, name: string): string {
  const { profiles } = deps.runSettings(project)
  const found = profileNamed(profiles, name)
  if (found !== undefined) return found.id
  throw new EditRefused(`there is no launch profile "${name}"; ${profiles.length === 0 ? 'there are none' : `there are ${profiles.map((each) => each.name).join(', ')}`}`)
}

function accountNamed(accounts: readonly NamedAccount[], wanted: string): RunAccount {
  const found = accounts.filter((each) => same(each.key, wanted))
  const matched = found.length > 0 ? found : accounts.filter((each) => same(each.name, wanted))
  const line = (list: readonly NamedAccount[]) => list.map((each) => `${each.key} (${profileText({ provider: each.provider, model: null, effort: null })})`).join(', ')
  if (matched.length === 0) throw new EditRefused(`there is no account "${wanted}"; ${accounts.length === 0 ? 'there are none' : `there are ${line(accounts)}`}`)
  if (matched.length > 1) throw new EditRefused(`"${wanted}" names several accounts: ${line(matched)}; name one by its key`)
  return { provider: matched[0]!.provider, key: matched[0]!.key }
}
