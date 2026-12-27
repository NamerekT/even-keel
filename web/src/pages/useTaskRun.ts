import { linkedNames } from '../../../src/agent/model-links.js'
import type { RunSettings } from '../../../src/sessions/launch.js'
import { isEmptyProfile, profileOf } from '../../../src/sessions/profiles.js'
import type { TaskRun } from '../../../src/sessions/runs.js'
import type { EvenKeelState } from '../../../src/state.js'
import { t } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import { taskProject } from '../state.js'
import type { StripLine } from '../ui/fieldStripFit.js'
import { waitLine } from './LaunchPick.js'
import { launchAccounts, projectMachinesOf } from './launchAccounts.js'
import { launchSettings, variedLevels, waitOf } from './launchChoice.js'
import { runDraftOf } from './runPick.js'

/** What a task without a run of its own takes from its project. */
export function runAbove({ config, runLevels }: EvenKeelState, project: string): RunSettings {
  return { ...launchSettings(config.profiles, config.shared, config.projects[project]), ...variedLevels(runLevels, project) }
}

/** What a run's sessions would wait for, as the strip under the launch choice says it; `null` — they would start. */
export function runWait(state: EvenKeelState, project: string, run: TaskRun, above: RunSettings): StripLine | null {
  const now = new Date()
  const { view } = launchAccounts(state, projectMachinesOf(state, project))
  return waitLine(waitOf(run, above, view, now, linkedNames(state.modelNames, state.modelLacks)), view, now)
}

export interface TaskRunLook {
  /** The profile's name, or what stands in its place. */
  name: string
  /** The agent of the account it runs on; `null` — no account. */
  agent: string | null
  wait: StripLine | null
}

/** The task's saved run in a few words; the choice itself is `TaskRunPick`. */
export function useTaskRunLook(task: string): TaskRunLook | null {
  const { state } = useLive()
  if (state === null) return null
  const project = taskProject(state, task)
  const run = runDraftOf(state.runs?.[project]?.[task])
  const above = runAbove(state, project)
  const chosen = run.profile ?? above.chosen
  const name =
    (run.profile ?? null) === null && !isEmptyProfile(run)
      ? t.launch.ownName
      : chosen === null
        ? t.launch.noProfile
        : (profileOf(state.config.profiles, chosen)?.name ?? t.launch.gone)
  const account = run.account ?? { provider: above.provider, key: above.accounts[above.provider] ?? '' }
  return { name, agent: account.key === '' ? null : account.provider, wait: runWait(state, project, run, above) }
}
