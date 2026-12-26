import { EFFORTS } from '../agent/providers.js'
import { choiceOf } from '../machine/choice.js'
import { fail } from '../notice/notice.js'
import { isOpen, runLabelOf, runLabelText, type RunLabel, type Task } from '../tracker/model.js'
import { isEmptyProfile, NO_PROFILE, PROFILE_FIELDS, profileFields, profileFieldsOf, profileOf, type ProfileFields, type RunProfile } from './profiles.js'

/** An account folder and the agent it is of. */
export interface RunAccount {
  provider: string
  key: string
}

/**
 * What a machine elsewhere says of its sessions (BTN-2106, `docs/sessions/models.md`, "A machine's levels"): a launch
 * profile by its id and an account, named by the hub's folder as everywhere. A part left `null` is as the level above says.
 */
export interface RunLevel {
  profile: string | null
  account: RunAccount | null
}

/** The two levels of one machine elsewhere for one project: the machine's own and the project's there. */
export interface RunLevels {
  machine?: RunLevel
  project?: RunLevel
}

/** A machine's launch levels: its own, absent where it has none, and by project the one of the project there. */
export interface MachineLevels {
  own?: RunLevel
  projects: Record<string, RunLevel>
}

/** The machine's two levels of a project, as `runSettings` takes them. */
export function levelsOn({ own, projects }: MachineLevels, project: string | undefined): RunLevels {
  const there = project === undefined ? undefined : projects[project]
  return { ...(own !== undefined && { machine: own }), ...(there !== undefined && { project: there }) }
}

export const isEmptyLevel = (level: RunLevel): boolean => level.profile === null && level.account === null

/**
 * What a task's sessions run on, kept by Even Keel and not by the tracker (BTN-983): a launch profile of the settings
 * by its id, or an unnamed one of its own fields ("only for this task", BTN-2104), and an account. Each part left
 * `null` is "as the project says".
 */
export interface TaskRun extends ProfileFields {
  /** The id of a profile of the settings; the fields are `null` then. */
  profile: string | null
  account: RunAccount | null
  /**
   * Where the task itself says it runs (BTN-1623, BTN-2512, `docs/machines/pins.md`): machines
   * by id and systems (`MachineChoice`), each once. Absent — as its component says; empty — any machine, over the component.
   */
  machines?: string[]
}

export interface StoredRun extends TaskRun {
  project: string
  task: string
}

/** A run with the fields given, the rest as the project says. */
export const taskRun = (own: Partial<TaskRun>): TaskRun => ({ profile: null, account: null, ...NO_PROFILE, ...own })

/**
 * The run a page command or a tasks server call names, checked; `null` — nothing is set, the task runs as its project
 * says. A profile named goes over the fields. Throws `run.*` and `profile.*` notices.
 */
export function taskRunOf(raw: Record<string, unknown>, profiles: readonly RunProfile[]): TaskRun | null {
  const machines = machinesOf(raw.machines)
  const profile = raw.profile ?? null
  if (profile !== null && typeof profile !== 'string') throw fail('request.required', { field: 'profile' })
  if (profile !== null && profileOf(profiles, profile) === undefined) throw fail('profile.unknown', { name: profile, known: profiles.map((each) => each.name) })
  const run: TaskRun = { profile, account: accountOf(raw.account), ...(profile === null ? profileFieldsOf(raw) : NO_PROFILE), ...(machines !== undefined && { machines }) }
  return isEmptyRun(run) ? null : run
}

export const isEmptyRun = (run: TaskRun): boolean => run.profile === null && run.account === null && isEmptyProfile(run) && run.machines === undefined

/** A machine's launch level as the page sends it, checked as a run's profile and account are (BTN-2106). */
export function runLevelOf(raw: Record<string, unknown>, profiles: readonly RunProfile[]): RunLevel {
  const { profile, account } = taskRunOf({ profile: raw.profile, account: raw.account }, profiles) ?? taskRun({})
  return { profile, account }
}

function accountOf(raw: unknown): RunAccount | null {
  if (raw === undefined || raw === null) return null
  const { provider, key } = raw as Record<string, unknown>
  if (typeof provider !== 'string' || typeof key !== 'string' || key.trim() === '') throw fail('request.required', { field: 'account' })
  return { provider, key: key.trim() }
}

/** The choice of machines a run names; `undefined` — it names none, so does a list of blanks. */
function machinesOf(raw: unknown): string[] | undefined {
  if (raw === undefined || raw === null) return undefined
  const choice = choiceOf(raw)
  if (choice === null) throw fail('request.required', { field: 'machines' })
  return choice.length === 0 && (raw as string[]).length > 0 ? undefined : choice
}

/**
 * A change of a run: the parts named, `null` to clear one; a profile by its id, `machines` as `MachineChoice` — a tasks
 * server call's names resolved; an empty list of them is a choice too, any machine.
 */
export type RunPatch = Partial<ProfileFields> & { profile?: string | null; account?: RunAccount | null; machines?: string[] | null }

/**
 * The run after a change, checked as `taskRunOf` checks it; `null` — nothing is left set. A field named on a task with a
 * named profile makes its own copy of that profile: the profile itself stays as it is. A new provider drops the model,
 * the window and the prompt the change does not name: they were the other agent's model's.
 */
export function patchedRun(current: TaskRun | undefined, patch: RunPatch, profiles: readonly RunProfile[]): TaskRun | null {
  const account = 'account' in patch ? patch.account : current?.account
  const machines = 'machines' in patch ? patch.machines : current?.machines
  const named = PROFILE_FIELDS.filter((field) => field in patch)
  if (patch.profile != null || named.length === 0) {
    const { profile = null, ...fields } = 'profile' in patch ? { profile: patch.profile } : (current ?? {})
    return taskRunOf({ ...fields, profile, account, machines }, profiles)
  }
  const base = current === undefined || 'profile' in patch ? NO_PROFILE : profileFields(profileOf(profiles, current.profile) ?? current)
  const provider = 'provider' in patch ? (patch.provider ?? null) : base.provider
  const moved = (provider?.trim().toLowerCase() ?? null) !== base.provider
  const kept = moved ? { ...NO_PROFILE, effort: base.effort } : base
  return taskRunOf({ ...kept, provider, ...Object.fromEntries(named.map((field) => [field, patch[field]])), account, machines }, profiles)
}

export function sameRun(one: TaskRun | null | undefined, other: TaskRun | null | undefined): boolean {
  const text = (run: TaskRun | null | undefined) => {
    const { machines, ...rest } = runFields(run ?? taskRun({}))
    return JSON.stringify([rest, machines === undefined ? null : [...machines].sort()])
  }
  return text(one) === text(other)
}

/** The run's fields without its record's project and task, the machines only where the task has its own choice. */
export function runFields(run: TaskRun): TaskRun {
  const account = run.account == null ? null : { provider: run.account.provider, key: run.account.key }
  return { profile: run.profile, account, ...profileFields(run), ...(run.machines !== undefined && { machines: [...run.machines] }) }
}

/** The effort as a session of the provider gets it: none where the provider does not take that level. */
export function effortOf(effort: string | null, provider: string): string | null {
  return effort !== null && EFFORTS[provider]?.includes(effort) === true ? effort : null
}

/** A profile's model and effort as the page and a tasks server answer name them: `Claude | opus · high`, `Codex`, `high`. */
export function profileText({ provider, model, effort }: Pick<ProfileFields, 'provider' | 'model' | 'effort'>): string {
  const run = provider === null ? null : runLabelText({ provider, model })
  return [run, effort].filter((part) => part !== null).join(' · ')
}

export interface RunStore {
  save: (run: StoredRun) => void
  drop: (project: string, task: string) => void
  /** The project's run labels are moved: its mark goes. */
  imported: (project: string) => void
}

const keyOf = (project: string, task: string) => `${project}\n${task}`

/**
 * The runs of the tasks, by project id and task, in memory and written behind into `task_runs` (`runs-store.ts`, step 47,
 * `docs/storage.md`). `pending` are the projects that read run labels before the update: the first list of each of a
 * project's readers moves the run label of each open task into a run, once (`importLabels`).
 */
export class TaskRuns {
  private readonly runs = new Map<string, StoredRun>()
  private readonly pending: Set<string>
  /** By pending project: the readers whose labels are moved this run. */
  private readonly movedReaders = new Map<string, Set<string>>()

  constructor(
    loaded: StoredRun[] = [],
    pending: string[] = [],
    private readonly store: RunStore = { save: () => {}, drop: () => {}, imported: () => {} },
  ) {
    for (const run of loaded) this.runs.set(keyOf(run.project, run.task), run)
    this.pending = new Set(pending)
  }

  of(project: string, task: string): TaskRun | undefined {
    const run = this.runs.get(keyOf(project, task))
    return run === undefined ? undefined : runFields(run)
  }

  /** `null` — the task runs as its project says again. */
  set(project: string, task: string, run: TaskRun | null): void {
    if (run === null) {
      if (this.runs.delete(keyOf(project, task))) this.store.drop(project, task)
      return
    }
    const stored = { project, task, ...runFields(run) }
    this.runs.set(keyOf(project, task), stored)
    this.store.save(stored)
  }

  /** The runs of the project's tasks by task id, for the page. */
  ofProject(project: string): Record<string, TaskRun> {
    const found: Record<string, TaskRun> = {}
    for (const run of this.runs.values()) if (run.project === project) found[run.task] = runFields(run)
    return found
  }

  /**
   * Once per reader of a project that read run labels before the update: each open task of a reader's first list with
   * one run label and no run yet gets that label as its run. A task with several was launched as its project said, and
   * still is. `runOf` — the run of a label (`runOfLabel`); `null` — it says what the project says. The labels stay in
   * the tracker. `lists` are the readers' lists so far, `readers` all of the project's: its mark goes once every reader
   * has been moved (BTN-1253), until then a restart moves the moved readers again. Returns the tasks moved.
   */
  importLabels(
    project: string,
    lists: ReadonlyMap<string, readonly Pick<Task, 'id' | 'labels' | 'status'>[]>,
    readers: readonly string[],
    runOf: (label: RunLabel) => TaskRun | null = ({ provider, model }) => taskRun({ provider, model }),
  ): string[] {
    if (!this.pending.has(project)) return []
    const done = this.movedReaders.get(project) ?? new Set<string>()
    this.movedReaders.set(project, done)
    const moved: string[] = []
    for (const [reader, tasks] of lists) {
      if (done.has(reader)) continue
      done.add(reader)
      for (const task of tasks) if (this.importLabel(project, task, runOf)) moved.push(task.id)
    }
    if (readers.every((reader) => done.has(reader))) {
      this.pending.delete(project)
      this.movedReaders.delete(project)
      this.store.imported(project)
    }
    return moved
  }

  private importLabel(project: string, task: Pick<Task, 'id' | 'labels' | 'status'>, runOf: (label: RunLabel) => TaskRun | null): boolean {
    if (!isOpen(task.status) || this.runs.has(keyOf(project, task.id))) return false
    const labels = new Map<string, RunLabel>()
    for (const label of task.labels) {
      const run = runLabelOf(label)
      if (run !== null) labels.set(`${run.provider}|${run.model ?? ''}`, run)
    }
    const [only] = labels.values()
    if (labels.size !== 1 || only === undefined) return false
    const run = runOf(only)
    if (run === null) return false
    this.set(project, task.id, run)
    return true
  }

  /** Drops the project's runs in memory; their rows go with `forgetProjectRows`. */
  forget(project: string): void {
    for (const [key, run] of this.runs) if (run.project === project) this.runs.delete(key)
    this.pending.delete(project)
    this.movedReaders.delete(project)
  }

  /** The tasks on the profile. */
  onProfile(profile: string): { project: string; task: string }[] {
    return [...this.runs.values()].filter((run) => run.profile === profile).map(({ project, task }) => ({ project, task }))
  }

  /**
   * The project's tasks got new ids (BTN-1074, its tracker switched): each run goes to its task's new id. All leave
   * their old ids first: an old id may be another task's new one (BTN-1294).
   */
  rename(project: string, names: ReadonlyMap<string, string>): void {
    const moved = [...this.runs.values()].flatMap((run) => {
      const to = run.project === project ? names.get(run.task) : undefined
      return to === undefined || to === run.task ? [] : [{ run, to }]
    })
    for (const { run } of moved) this.set(project, run.task, null)
    for (const { run, to } of moved) this.set(project, to, runFields(run))
  }
}
