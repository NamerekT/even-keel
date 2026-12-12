import type { ProfileFields } from '../../../src/sessions/profiles.js'
import { sameRun, taskRun, type RunAccount, type TaskRun } from '../../../src/sessions/runs.js'

/** The run the card's draft starts from: a task without one runs as its project says. */
export const runDraftOf = (run: TaskRun | null | undefined): TaskRun => run ?? taskRun({})

/** The draft after another launch is picked: a profile with its account, or the task's own fields; the machines stay. */
export function withLaunch(draft: TaskRun, launch: { profile: string | null; account: RunAccount | null; fields?: ProfileFields }): TaskRun {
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
