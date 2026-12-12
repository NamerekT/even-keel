import { randomUUID } from 'node:crypto'
import type { ModelNames } from '../agent/models-dev.js'
import { EFFORTS } from '../agent/providers.js'
import { fail, noticeOf, type Notice } from '../notice/notice.js'
import { OPENCODE } from '../opencode/name.js'
import { limitOf, readCatalogue } from '../opencode/window.js'
import type { ServerDeps } from '../server-control.js'
import type { ServiceContext } from '../service.js'
import { keptRun, type RunSettings } from '../sessions/launch.js'
import type { LaunchDraftCheck, LaunchProfileCheck, ModelRoute, ModelRows } from '../sessions/model-view.js'
import { checkEffort, checkModel, type ModelFacts } from '../sessions/profile-check.js'
import { profileFieldsOf, profileNameOf, profileOf, sameProfile, type ProfileFields, type RunProfile } from '../sessions/profiles.js'
import type { TaskRun, TaskRuns } from '../sessions/runs.js'
import { placeOf } from './model-names.js'
import { modelRoutes, modelRows } from './model-rows.js'
import { hubRunSettings } from './run-levels.js'

/** A launch profile as the editor or a tasks server call sends it, not checked yet; no `id` — a new one. */
export type ProfileDraft = Record<string, unknown>

export interface LaunchProfilesControl {
  /** What saving the draft would say, nothing written. */
  check(draft: ProfileDraft): Promise<LaunchProfileCheck>
  /** Where a draft would run, by the lists read so far; a draft that does not read as fields runs nowhere. */
  routes(draft: ProfileDraft): ModelRoute[]
  /** The models of every connected account (`models/list` of each), one row a model. */
  models(): Promise<ModelRows>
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
  'launch/check': async ({ launchProfiles }, body): Promise<LaunchDraftCheck> => ({ ...(await launchProfiles.check(body)), routes: launchProfiles.routes(body) }),
  'launch/models': ({ launchProfiles }) => launchProfiles.models(),
  'launch/save': ({ launchProfiles }, body) => launchProfiles.save(body),
}

export interface LaunchProfilesDeps {
  profiles(): readonly RunProfile[]
  save(profile: RunProfile): void
  remove(id: string, by: string | null): void
  runSettings(project: string): RunSettings
  modelNames?: ModelNames
  taskRuns: Pick<TaskRuns, 'of' | 'onProfile'>
  setRun(project: string, task: string, run: TaskRun | null): void
  models: ModelFacts
  /** The editor's list and routes; absent — empty ones (tests). */
  routes?(fields: ProfileFields): ModelRoute[]
  rows?(): Promise<ModelRows>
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
  const warningOf = async (fields: ProfileFields, before?: ProfileFields) => {
    const asBefore = (over: Partial<ProfileFields>) => before !== undefined && sameProfile({ ...fields, prompt: before.prompt, ...over }, before)
    if (before === undefined || !asBefore({ window: before.window })) checkEffort(deps.models, fields)
    return before !== undefined && asBefore({ effort: before.effort }) ? null : checkModel(deps.models, fields)
  }
  return {
    warningOf,
    check: async (draft) => {
      try {
        return { problem: null, warning: (await checked(draft)).warning }
      } catch (error) {
        return { problem: noticeOf(error), warning: null }
      }
    },
    routes: (draft) => {
      try {
        return deps.routes?.(profileFieldsOf(draft)) ?? []
      } catch {
        return []
      }
    },
    models: async () => (await deps.rows?.()) ?? { rows: [], open: [] },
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
      for (const { project, task, run } of tasks) deps.setRun(project, task, keptRun({ ...run, profile: by }, deps.runSettings(project), false, deps.modelNames))
    },
  }
}

/** The launch profiles on the hub's settings, its task runs and its account folders. */
export function wireLaunchProfiles(ctx: Pick<ServiceContext, 'configStore' | 'contextWindows' | 'homes' | 'machineLink' | 'models' | 'modelsDev' | 'modelNames' | 'setTaskRun' | 'taskRuns' | 'writes'>): LaunchProfilesControl {
  return launchProfiles({
    profiles: () => ctx.configStore.current.profiles,
    save: (profile) => ctx.configStore.saveLaunchProfile(profile),
    remove: (id, by) => {
      ctx.configStore.removeLaunchProfile(id, by)
      ctx.writes.add("the machines' launch levels", ctx.machineLink.runLevels.replaceProfile(id, by))
    },
    runSettings: (project) => hubRunSettings(ctx, project),
    modelNames: ctx.modelNames,
    taskRuns: ctx.taskRuns,
    setRun: (project, task, run) => ctx.setTaskRun(project, task, run),
    models: {
      homes: () => ctx.homes.list(),
      modelsOf: (home) => ctx.models.of(home),
      nameOn: (want, home) => ctx.modelNames.nameOn(want, { provider: home.agent, key: home.key }),
      // OpenCode's own catalogue names every model's context; what models.dev does not is known once a session was asked for it.
      contextOf: async (home, model) =>
        (home.agent === OPENCODE ? limitOf(await readCatalogue(home.dir), model)?.context : undefined) ?? ctx.modelsDev.current.contextOf({ provider: home.agent, model }) ?? ctx.contextWindows.kept(home.key, model),
      effortsOf: (named) => ctx.modelsDev.current.effortsOf(named),
    },
    routes: (fields) =>
      modelRoutes(
        {
          homes: () => ctx.homes.list(),
          nameOn: (want, home) => ctx.modelNames.nameOn(want, { provider: home.agent, key: home.key }),
          lacks: (home, model) => ctx.models.missing(home, model) !== null,
          takes: (named, effort) => EFFORTS[named.provider]?.includes(effort) === true && ctx.modelNames.takes(named, effort),
        },
        fields,
      ),
    rows: async () => modelRows(ctx.modelsDev.current, await Promise.all(ctx.homes.list().map(async (home) => ({ list: await ctx.models.of(home), place: placeOf(ctx, home) })))),
  })
}
