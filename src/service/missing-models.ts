import type { AccountHome } from '../account/homes.js'
import type { RunChoice } from '../sessions/launch.js'
import type { TaskRun } from '../sessions/runs.js'

/** What the check reads: the task's launch choice, the hub's account folders and the models it already keeps. */
export interface MissingModelContext {
  choiceFor: (project: string | undefined, task?: string) => RunChoice
  homes: { find(key: string): AccountHome | undefined }
  models: { missing(home: AccountHome, model: string): string[] | null }
}

/**
 * The models nearest the run's model when the account its task would start on lacks it (BTN-2042): the account of the
 * run's provider in the project's pool, by the list `ModelCatalog` keeps; `null` — it has it, no list is kept, or the task
 * would run on another provider. Never reads a list: a write of the tasks tools and the page's state ask on the spot.
 */
export function missingModelOf(ctx: MissingModelContext, project: string, task: string, run: TaskRun): string[] | null {
  if (run.provider === null || run.model === null) return null
  const choice = ctx.choiceFor(project, task)
  if (choice.provider !== run.provider || choice.model === null) return null
  const home = ctx.homes.find(choice.account)
  return home === undefined ? null : ctx.models.missing(home, choice.model)
}

/** By provider, the run models of the projects' tasks their accounts lack, each once: `RunLabelTag` marks them. */
export function missingModels(ctx: MissingModelContext, runs: Record<string, Record<string, TaskRun>>): Record<string, string[]> {
  const found: Record<string, string[]> = {}
  for (const [project, tasks] of Object.entries(runs)) {
    for (const [task, run] of Object.entries(tasks)) {
      if (run.provider === null || run.model === null || found[run.provider]?.includes(run.model)) continue
      if (missingModelOf(ctx, project, task, run) !== null) (found[run.provider] ??= []).push(run.model)
    }
  }
  return found
}
