import { sameChoice, type MachineChoice } from '../../../src/machine/choice.js'
import type { ProfileFields } from '../../../src/sessions/profiles.js'
import { sameRun, taskRun, type RunAccount, type TaskRun } from '../../../src/sessions/runs.js'

/** The run the card's draft starts from: a task without one runs as its project says. */
export const runDraftOf = (run: TaskRun | null | undefined): TaskRun => run ?? taskRun({})

/** A launch as the card's list gives it: a profile with its account, or the task's own fields. */
export interface RunLaunch {
  profile: string | null
  account: RunAccount | null
  fields?: ProfileFields
}

/** The draft after another launch is picked: a profile with its account, or the task's own fields; the machines stay. */
export function withLaunch(draft: TaskRun, launch: RunLaunch): TaskRun {
  const { profile, account, fields } = launch
  return taskRun({ ...fields, profile, account, ...(draft.machines !== undefined && { machines: draft.machines }) })
}

/** The machines picked for the task alone; `null` — the same as it has without a choice of its own (BTN-2512). */
export const machinesPick = (choice: MachineChoice, inherited: MachineChoice): string[] | null => (sameChoice(choice, inherited) ? null : [...choice])

/** Whether the launch is the task's own, whatever machines it runs on. */
export const ownLaunch = (draft: TaskRun): boolean => runChange(undefined, withPicks(draft, { machines: null })) !== null

/** The run the draft asks for, as the `task/run` command takes it, whole; `null` — the task has it already. */
export const runChange = (run: TaskRun | null | undefined, draft: TaskRun): TaskRun | null => (sameRun(run, draft) ? null : draft)

/** What was picked on the card and is not saved yet: only the parts touched, the rest follows the saved run. */
export interface RunPicks {
  launch?: RunLaunch
  /** The task's own choice of machines, empty — any machine; `null` — none of its own: as its component says. */
  machines?: string[] | null
}

/** The saved run with the picks over it. */
export function withPicks(run: TaskRun | null | undefined, picks: RunPicks | null): TaskRun {
  const saved = runDraftOf(run)
  const launched = picks?.launch === undefined ? saved : withLaunch(saved, picks.launch)
  if (picks?.machines === undefined) return launched
  const { machines: _, ...rest } = launched
  return picks.machines === null ? rest : { ...rest, machines: picks.machines }
}
