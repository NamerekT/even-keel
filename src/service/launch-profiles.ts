import { randomUUID } from 'node:crypto'
import { runSettings } from '../config.js'
import { fail, noticeOf, type Notice } from '../notice/notice.js'
import { OPENCODE } from '../opencode/name.js'
import { limitOf, readCatalogue } from '../opencode/window.js'
import type { ServerDeps } from '../server-control.js'
import type { ServiceContext } from '../service.js'
import { keptRun, type RunSettings } from '../sessions/launch.js'
import { checkModel, type ModelFacts } from '../sessions/profile-check.js'
import { profileFieldsOf, profileNameOf, profileOf, sameProfile, type ProfileFields, type RunProfile } from '../sessions/profiles.js'
import type { TaskRun, TaskRuns } from '../sessions/runs.js'

/** A launch profile as the editor or a tasks server call sends it, not checked yet; no `id` — a new one. */
export type ProfileDraft = Record<string, unknown>

export interface LaunchProfileCheck {
  /** Why it would not be saved; `null` — it would. */
  problem: Notice | null
  /** It is saved, but its model may not be there (`profile.modelUnlisted`). */
  warning: Notice | null
}

export interface LaunchProfilesControl {
  /** What saving the draft would say, nothing written. */
  check(draft: ProfileDraft): Promise<LaunchProfileCheck>
  save(draft: ProfileDraft): Promise<{ id: string; warning: Notice | null }>
  /** Every level on it goes to the profile `by`; `null` — to what the level above says. */
  remove(id: string, by: string | null): void
  /**
   * The same check of fields a task keeps for itself ("only for this task"), `before` — what it runs on now: throws as
   * `save` does, returns the warning.
   */
  warningOf(fields: ProfileFields, before?: ProfileFields): Promise<Notice | null>
}

export const LAUNCH_QUERIES: Record<string, (deps: ServerDeps, body: Record<string, unknown>) => Promise<unknown>> = {
  'launch/check': ({ launchProfiles }, body) => launchProfiles.check(body),
  'launch/save': ({ launchProfiles }, body) => launchProfiles.save(body),
}

export interface LaunchProfilesDeps {
  profiles(): readonly RunProfile[]
  save(profile: RunProfile): void
  remove(id: string, by: string | null): void
  runSettings(project: string): RunSettings
  taskRuns: Pick<TaskRuns, 'of' | 'onProfile'>
  setRun(project: string, task: string, run: TaskRun | null): void
  models: ModelFacts
}

/**
 * The launch profiles' commands (BTN-2104): one check for the page and the tasks server, and a delete that leaves no
 * level on a profile that is gone.
 */
export function launchProfiles(deps: LaunchProfilesDeps): LaunchProfilesControl {
  const checked = async (draft: ProfileDraft): Promise<{ profile: RunProfile; warning: Notice | null }> => {
    const id = typeof draft.id === 'string' && draft.id !== '' ? draft.id : null
    const all = deps.profiles()
    const before = profileOf(all, id)
    if (id !== null && before === undefined) throw fail('profile.unknown', { name: id, known: all.map((each) => each.name) })
    const name = profileNameOf(draft.name, all.filter((each) => each.id !== id))
    const fields = profileFieldsOf(draft)
    return { profile: { id: id ?? randomUUID(), name, ...fields }, warning: await warningOf(fields, before) }
  }
  // What ran until now is not refused for an account signed out since: the accounts are asked for a new model or window.
  const warningOf = async (fields: ProfileFields, before?: ProfileFields) =>
    before !== undefined && sameProfile({ ...fields, effort: before.effort, prompt: before.prompt }, before) ? null : checkModel(deps.models, fields)
  return {
    warningOf,
    check: async (draft) => {
      try {
        return { problem: null, warning: (await checked(draft)).warning }
      } catch (error) {
        return { problem: noticeOf(error), warning: null }
      }
    },
    save: async (draft) => {
      const { profile, warning } = await checked(draft)
      // Another save may have taken the name while the accounts were asked for their models.
      profileNameOf(profile.name, deps.profiles().filter((each) => each.id !== profile.id))
      deps.save(profile)
      return { id: profile.id, warning }
    },
    remove: (id, by) => {
      const tasks = deps.taskRuns.onProfile(id).map(({ project, task }) => ({ project, task, run: deps.taskRuns.of(project, task)! }))
      deps.remove(id, by)
      for (const { project, task, run } of tasks) deps.setRun(project, task, keptRun({ ...run, profile: by }, deps.runSettings(project), false))
    },
  }
}

/** The launch profiles on the hub's settings, its task runs and its account folders. */
export function wireLaunchProfiles(ctx: Pick<ServiceContext, 'configStore' | 'contextWindows' | 'homes' | 'models' | 'setTaskRun' | 'taskRuns'>): LaunchProfilesControl {
  return launchProfiles({
    profiles: () => ctx.configStore.current.profiles,
    save: (profile) => ctx.configStore.saveLaunchProfile(profile),
    remove: (id, by) => ctx.configStore.removeLaunchProfile(id, by),
    runSettings: (project) => runSettings(ctx.configStore.current, project),
    taskRuns: ctx.taskRuns,
    setRun: (project, task, run) => ctx.setTaskRun(project, task, run),
    models: {
      homes: (agent) => ctx.homes.list().filter((home) => home.agent === agent),
      modelsOf: (home) => ctx.models.of(home),
      // OpenCode's own catalogue names every model's context; another agent's is known once a session was asked for it.
      contextOf: async (home, model) => (home.agent === OPENCODE ? (limitOf(await readCatalogue(home.dir), model)?.context ?? null) : ctx.contextWindows.kept(home.key, model)),
    },
  })
}
