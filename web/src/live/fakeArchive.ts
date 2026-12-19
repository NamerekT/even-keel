import type { ArchivePage, EvenKeelState } from '../../../src/state.js'
import type { Task } from '../../../src/tracker/model.js'

/** How long a fake page of the archive takes, so the pressed button's spinner shows. */
const PAGE_MS = 700
const SLOW_MS = 4000
const PAGE = 64
let asked = 0

/** `?archive=many` (BTN-1445): the first project's trackers hold this many closed tasks beyond the state's. */
export function fakeArchiveCount(param: string | null): number {
  return param === 'many' ? 300 : param === 'few' ? 20 : 0
}

export function withFakeArchive(state: EvenKeelState, count: number): EvenKeelState {
  const project = state.projects[0]
  return project === undefined || count === 0 ? state : { ...state, archiveMore: { [project]: count } }
}

/** `?parents=closed` (BTN-1971): the first project has this many more closed parents, so the "Parents" view has an archive of its own. */
export const FAKE_CLOSED_PARENTS = 20

export function withClosedParents(state: EvenKeelState): EvenKeelState {
  const project = state.projects[0]
  if (project === undefined) return state
  const prefix = (state.taskPrefixes[project] ?? 'APP').toUpperCase()
  const closed = Array.from({ length: FAKE_CLOSED_PARENTS }, (_, index) => {
    const subtasks = 2 + (index % 4)
    return {
      id: `${prefix}-${1000 + index}`,
      title: `Closed parent ${index + 1}`,
      status: { name: 'Done', category: 'Won' as const },
      blockedBy: [],
      parent: null,
      subtasks,
      closedSubtasks: subtasks,
      milestone: { label: 'v0.1 — каркас', targetDate: null },
      priority: 'none' as const,
      labels: [],
      estimate: null,
      question: false,
    }
  })
  return { ...state, parents: { ...state.parents, [project]: [...(state.parents?.[project] ?? []), ...closed] } }
}

/** The fake trackers' older closed tasks of the project: numbers the state does not use, the newest first. */
function olderTasks(state: EvenKeelState, project: string, count: number): Task[] {
  const prefix = (state.taskPrefixes[project] ?? 'APP').toUpperCase()
  const used = new Set(state.tasks.map((task) => task.id))
  const tasks: Task[] = []
  for (let number = count * 2; number > 0 && tasks.length < count; number--) {
    const id = `${prefix}-${number}`
    if (used.has(id)) continue
    tasks.push(closedTask(id, `Older closed task ${number}`, number > count ? 'v0.2' : 'v0.1'))
  }
  return tasks
}

function closedTask(id: string, title: string, milestone: string | null): Task {
  return {
    id,
    title,
    // No canceled ones: the chain's archive leaves them to "Outside the chain" (BTN-1972).
    status: { name: 'Done', category: 'Won' },
    blockedBy: [],
    parent: null,
    subtasks: 0,
    milestone: milestone === null ? null : { label: milestone, targetDate: null },
    priority: 'none',
    labels: [],
    estimate: null,
    question: false,
  }
}

/** What the service's `archive/has` answers on `dev:fake`: every task that left the state was closed. */
export function fakeArchiveHas(ids: readonly string[]): Task[] {
  return ids.map((id) => closedTask(id, `Closed task ${id}`, null))
}

/**
 * What the service's `archive/page` answers on `dev:fake`: offsets as cursors, paged on to `focus`. `?archivePage=` (BTN-2111):
 * `slow` takes four seconds, `error` fails every second request.
 */
export async function fakeArchivePage(state: EvenKeelState, body: Record<string, unknown>, count: number, mode: string | null): Promise<ArchivePage> {
  asked += 1
  const fails = mode === 'error' && asked % 2 === 0
  await new Promise((resolve) => setTimeout(resolve, mode === 'slow' ? SLOW_MS : PAGE_MS))
  if (fails) throw new Error('fake: the tracker does not answer')
  const project = String(body.project)
  if (project !== state.projects[0]) return { tasks: [], next: null }
  const all = olderTasks(state, project, count)
  const from = typeof body.after === 'string' ? Number(body.after) : 0
  const found = typeof body.focus === 'string' ? all.findIndex((task) => task.id === body.focus) : -1
  const to = Math.min(all.length, Math.max(from + PAGE, found + 1))
  return { tasks: all.slice(from, to), next: to < all.length ? String(to) : null }
}
