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

/** The draft after a machine is ticked or unticked; `null` — any machine of the pool. */
export function withMachine(draft: TaskRun, machine: string | null): TaskRun {
  const { machines = [], ...rest } = draft
  const next = machine === null ? [] : machines.includes(machine) ? machines.filter((each) => each !== machine) : [...machines, machine]
  return next.length === 0 ? rest : { ...rest, machines: next }
}

/** The run the draft asks for, as the `task/run` command takes it, whole; `null` — the task has it already. */
export const runChange = (run: TaskRun | null | undefined, draft: TaskRun): TaskRun | null => (sameRun(run, draft) ? null : draft)

/** What was picked on the card and is not saved yet: only the parts touched, the rest follows the saved run. */
export interface RunPicks {
  launch?: RunLaunch
  /** The machines ticked; empty — any machine of the pool. */
  machines?: string[]
}

/** The saved run with the picks over it. */
export function withPicks(run: TaskRun | null | undefined, picks: RunPicks | null): TaskRun {
  const saved = runDraftOf(run)
  const launched = picks?.launch === undefined ? saved : withLaunch(saved, picks.launch)
  if (picks?.machines === undefined) return launched
  const { machines: _, ...rest } = launched
  return picks.machines.length === 0 ? rest : { ...rest, machines: picks.machines }
}
