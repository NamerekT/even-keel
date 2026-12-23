import { type EvenKeelConfig, isPlain } from '../config.js'
import type { Packages } from '../packages/service.js'
import { handoffNoteOf } from '../sessions/note.js'
import { TASKS_SERVER } from '../taskmcp/server.js'

/**
 * The handoff note a session of the task writes: through the tasks server when its project has it (BTN-1046), else a
 * file, one of its own in a project without git, whose folder is shared (BTN-964). `undefined` — the task's project is
 * not known: the note of a worktree.
 */
export function taskNoteOf(config: Pick<EvenKeelConfig, 'settings'>, packages: Pick<Packages, 'bringsServer'>, project: string | undefined, task: string): string {
  if (project === undefined) return handoffNoteOf(task, true, false)
  return handoffNoteOf(task, !isPlain(config, project), packages.bringsServer(project, TASKS_SERVER))
}
