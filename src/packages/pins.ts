import type { PackagesFile } from './model.js'

type Installs = Record<string, string>

export interface PinsDeps {
  file: () => PackagesFile
  log: (line: string) => void
  /** Pins went or moved: the installs nothing holds any more are pruned and the file saved. */
  changed: () => void
}

/**
 * The installs each task's sessions run on (`PackagesFile.pins`): an install a pin holds is never pruned. A project chat
 * is pinned as a task is, under its id (EKR-215).
 */
export class Pins {
  constructor(private readonly deps: PinsDeps) {}

  /** The task's pins as the file has them. */
  of(project: string, task: string): Installs | undefined {
    return this.deps.file().pins[project]?.[task]
  }

  ofProject(project: string): Record<string, Installs> {
    return structuredClone(this.deps.file().pins[project] ?? {})
  }

  /** Whether the task is pinned to exactly these installs. */
  same(project: string, task: string, installs: Installs): boolean {
    return sameInstalls(this.of(project, task) ?? {}, installs)
  }

  /** Writes the task's pins, none for no installs; the caller tells `changed`. */
  set(project: string, task: string, installs: Installs): void {
    const { pins } = this.deps.file()
    if (Object.keys(installs).length > 0) (pins[project] ??= {})[task] = installs
    else this.unpin(project, task)
  }

  /**
   * The hub takes a machine elsewhere's pins as its own (BTN-1992), so an update here keeps the install a task there
   * runs on, and with it the install's route: `pins` — the machine's, by project and task; `theirs` — the tasks the hub
   * gives that machine. A project the machine tells no pins of is left as it is; a task it pins no more is unpinned
   * here too, and an install the hub no longer has is not taken. `release` lets them go after the task.
   */
  holdElsewhere(pins: Record<string, Record<string, Installs>>, theirs: readonly { project: string; task: string }[]): void {
    let changed = false
    for (const { project, task } of theirs) {
      const told = pins[project]
      if (told === undefined) continue
      const kept = Object.fromEntries(Object.entries(told[task] ?? {}).filter(([name, id]) => this.deps.file().packages[name]?.installs.some((each) => each.id === id) === true))
      if (this.same(project, task, kept)) continue
      changed = true
      this.set(project, task, kept)
      this.deps.log(Object.keys(kept).length > 0
        ? `packages: ${task} on a machine elsewhere is pinned to ${JSON.stringify(kept)}: the hub keeps these installs`
        : `packages: ${task} on a machine elsewhere pins nothing any more: the hub lets its installs go`)
    }
    if (changed) this.deps.changed()
  }

  /** The task is done: its pins go, and with them the installs nothing holds any more. */
  release(project: string, task: string): void {
    if (this.of(project, task) === undefined) return
    this.unpin(project, task)
    this.deps.changed()
  }

  /** The chat's pins go, whatever project it is of: a machine stops a chat by its id alone (EKR-215). */
  releaseChat(chat: string): void {
    for (const project of Object.keys(this.deps.file().pins)) this.release(project, chat)
  }

  /**
   * The pins of the tasks `dropped` names go (BTN-1994): a task cancelled or gone from the tracker gets no cleanup, so
   * `release` never comes for it, nor for a chat archived without a stop (EKR-215). The installs nothing holds any more go with them, as after Done.
   */
  releaseDropped(dropped: (project: string, task: string) => boolean): void {
    const gone = Object.entries(this.deps.file().pins).flatMap(([project, tasks]) => Object.keys(tasks).filter((task) => dropped(project, task)).map((task) => ({ project, task })))
    if (gone.length === 0) return
    for (const { project, task } of gone) this.unpin(project, task)
    this.deps.log(`packages: the pins of ${gone.map((each) => each.task).join(', ')} go: the hub holds these tasks and chats open no more`)
    this.deps.changed()
  }

  private unpin(project: string, task: string): void {
    const { pins } = this.deps.file()
    const tasks = pins[project]
    if (tasks === undefined) return
    delete tasks[task]
    if (Object.keys(tasks).length === 0) delete pins[project]
  }
}

function sameInstalls(a: Installs, b: Installs): boolean {
  const names = Object.keys(a)
  return names.length === Object.keys(b).length && names.every((name) => a[name] === b[name])
}
