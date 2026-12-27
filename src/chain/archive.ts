import { closedAtOf, isOpen, type Task } from '../tracker/model.js'
import type { ClosedTask } from './store.js'

/**
 * The project's tasks of the archive closed since `since` that its trackers no longer give (BTN-66): a feed or a profile
 * gone, a task deleted, the last open task of the milestone closed. The page shows them as closed by the status, and
 * under the milestone with the priority and labels, the tracker last gave (BTN-1588).
 */
export function archivedShown(archive: readonly ClosedTask[], project: string, listed: readonly Task[], since: Date): Task[] {
  const ids = new Set(listed.map((task) => task.id))
  return archive.flatMap((closed) =>
    closed.project !== project || ids.has(closed.task) || closed.title === '' || !(Date.parse(closed.closedAt) >= since.getTime())
      ? []
      : [
          {
            id: closed.task,
            title: closed.title,
            status: { name: closed.status ?? 'Done', category: 'Won' as const },
            blockedBy: [],
            parent: null,
            subtasks: 0,
            milestone: closed.milestone,
            priority: closed.priority ?? 'none',
            labels: closed.labels ?? [],
            estimate: null,
            question: false,
          },
        ],
  )
}

/**
 * The project's closed tasks dated (BTN-1973): a tracker's own `closedAt` stays; one it does not date (Huly) takes the
 * merge closer's close of it (`merged`, `merge_closes`), else the close the chain archived. Never `modifiedOn`: a comment
 * on an old task would move it.
 */
export function withClosedAt(tasks: readonly Task[], project: string, archive: readonly ClosedTask[], merged: (task: string) => string | undefined): Task[] {
  const archived = new Map(archive.flatMap((closed) => (closed.project === project ? [[closed.task, closed.closedAt]] : [])))
  return tasks.map((task) => {
    if (task.closedAt !== undefined || isOpen(task.status)) return task
    const dated = closedAtOf(task.status, merged(task.id) ?? archived.get(task.id))
    return dated.closedAt === undefined ? task : { ...task, ...dated }
  })
}

export type ClosedFields = Pick<ClosedTask, 'title' | 'status' | 'milestone' | 'priority' | 'labels'>

/**
 * What the archive keeps of a task the chain closed: the first of `reads` that gives it — the chain's tasks, then the
 * parents, where a task that got subtasks went (BTN-1917) — else the archive's earlier row. `null` when none gives a
 * title: a row without one would show as a closed task with no name.
 */
export function closedFields(task: string, reads: readonly (readonly Task[])[], previous: ClosedTask | undefined): ClosedFields | null {
  const known = reads.flatMap((read) => read.filter((each) => each.id === task))[0]
  if (known !== undefined && known.title !== '') {
    return { title: known.title, status: known.status.name, milestone: known.milestone, priority: known.priority, labels: known.labels }
  }
  if (previous === undefined || previous.title === '') return null
  return { title: previous.title, status: previous.status, milestone: previous.milestone, priority: previous.priority, labels: previous.labels }
}
