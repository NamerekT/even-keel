import type { AccountHome } from '../account/homes.js'
import { runProfile, type RunChoice } from '../sessions/launch.js'
import type { RunProfile } from '../sessions/profiles.js'
import type { TaskRun } from '../sessions/runs.js'

/** What the check reads: the task's launch choice, the launch profiles, the hub's account folders and the models it already keeps. */
export interface MissingModelContext {
  choiceFor: (project: string | undefined, task?: string) => RunChoice
  configStore: { readonly current: { readonly profiles: readonly RunProfile[] } }
  homes: { find(key: string): AccountHome | undefined }
  models: { missing(home: AccountHome, model: string): string[] | null }
}

/** The agent and the model the run itself names, by its profile or its own fields; `null` — it names no model. */
function modelOfRun(ctx: MissingModelContext, run: TaskRun): { provider: string; model: string } | null {
  const own = runProfile(run, ctx.configStore.current.profiles)
  return own === undefined || own.provider === null || own.model === null ? null : { provider: own.provider, model: own.model }
}

/**
 * The models nearest the run's model when the account its task would start on lacks it (BTN-2042), by the list
 * `ModelCatalog` keeps; `null` — it has it, no list is kept, or the task's profile and account are of different agents.
 * Never reads a list: a write of the tasks tools and the page's state ask on the spot.
 */
export function missingModelOf(ctx: MissingModelContext, project: string, task: string, run: TaskRun): string[] | null {
  const named = modelOfRun(ctx, run)
  if (named === null) return null
  const choice = ctx.choiceFor(project, task)
  if (choice.mismatch !== undefined || choice.provider !== named.provider || choice.model === null) return null
  const home = ctx.homes.find(choice.account)
  return home === undefined ? null : ctx.models.missing(home, choice.model)
}

/** By provider, the run models of the projects' tasks their accounts lack, each once: `RunLabelTag` marks them. */
export function missingModels(ctx: MissingModelContext, runs: Record<string, Record<string, TaskRun>>): Record<string, string[]> {
  const found: Record<string, string[]> = {}
  for (const [project, tasks] of Object.entries(runs)) {
    for (const [task, run] of Object.entries(tasks)) {
      const named = modelOfRun(ctx, run)
      if (named === null || found[named.provider]?.includes(named.model)) continue
      if (missingModelOf(ctx, project, task, run) !== null) (found[named.provider] ??= []).push(named.model)
    }
  }
  return found
}
