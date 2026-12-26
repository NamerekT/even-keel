import { linkedNames } from '../../src/agent/model-links.js'
import { isSystemEntry, type MachineChoice } from '../../src/machine/choice.js'
import { launchLevel, settingsOver } from '../../src/sessions/launch.js'
import { levelsOn, type TaskRun } from '../../src/sessions/runs.js'
import type { EvenKeelState } from '../../src/state.js'
import { taskPlace } from './machineChoice.js'
import { runLookOf, type RunLook } from './ui/runLabel.js'

export type RunLookState = Pick<EvenKeelState, 'runs' | 'config' | 'account'> & Partial<Pick<EvenKeelState, 'runLevels' | 'modelNames' | 'tasks'>>

export interface TaskRan {
  /** The agent of the task's session, where the task is under way or closed. */
  agent?: string | undefined
  /** The machine the task is on; absent — the one it is pinned to, else the hub's own or not chosen yet. */
  machine?: string | undefined
}

/**
 * A task's run for its row (BTN-2114): the profile's model under the agent it runs on there, which the profile does not
 * tell — an account of another agent runs the same model. That agent is of the run's own account, else of the session,
 * else of the account the task's next session takes from the settings. One with no such model is passed over: the run
 * was changed since the session, or nothing starts on that account, and the profile's own agent stays.
 */
export function taskRunLook(state: RunLookState, project: string, task: string, { agent, machine }: TaskRan = {}): RunLook | null {
  const run = state.runs[project]?.[task]
  const look = runLookOf(run, state)
  if (run === undefined || look === null || look.provider === null || look.model === null) return look
  const want = { provider: look.provider, model: look.model }
  const names = linkedNames(state.modelNames)
  const runs = (on: { provider: string; key: string }) => names.nameOn(want, on) !== null
  const ran = run.account === null && agent !== undefined && (agent === want.provider || state.account.accounts.some((entry) => entry.agent === agent && runs({ provider: agent, key: entry.key })))
  const on = ran ? agent : accountOf(state, project, run, machine ?? onlyMachine(taskPlace(state, project, task).choice), runs)
  return on === undefined || on === look.provider ? look : { ...look, agent: on }
}

const onlyMachine = (choice: MachineChoice): string | undefined => (choice.length === 1 && !isSystemEntry(choice[0]!) ? choice[0] : undefined)

/** The agent of the account the task's next session takes; `undefined` — that one does not run the model. */
function accountOf({ config, runLevels }: RunLookState, project: string, run: TaskRun, machine: string | undefined, fits: (on: { provider: string; key: string }) => boolean): string | undefined {
  const own = machine === undefined ? undefined : runLevels?.[machine]
  const levels = own === undefined ? {} : levelsOn(own, project)
  const { provider, accounts } = settingsOver(config.profiles, [config.shared, launchLevel(levels.machine), config.projects[project], launchLevel(levels.project)])
  const account = run.account ?? { provider, key: accounts[provider] ?? '' }
  return fits(account) ? account.provider : undefined
}
