import { OWN_KEYS, type KeyedParts } from '../patch.js'
import type { ProjectTask } from '../state.js'
import type { Task } from '../tracker/model.js'

/** The events the stream sends in parts and what names an entry of each keyed part (`EventHub`). */
export const STATE_PARTS: Record<string, KeyedParts> = { state: { sessions: 'sessionId', eventLog: 'id', trackers: 'name', ci: OWN_KEYS, tasks: 'uid' } }

/**
 * `EvenKeelState.tasks` (BTN-2111): each task with its project and a name of its own across projects, the stream's key.
 * The key is a field, not a pair the page puts together, so a page open since before it applies such a patch too. A
 * project's tasks go by number: trackers list an edited task first and a closed one last, and each move would send the
 * order of every task.
 */
export function stateTasks(projects: readonly string[], shown: ReadonlyMap<string, readonly Task[]>): ProjectTask[] {
  return projects.flatMap((project) =>
    (shown.get(project) ?? [])
      .map((task) => ({ task, place: placeOf(task.id) }))
      .sort((a, b) => (a.place.key === b.place.key ? a.place.number - b.place.number : a.place.key < b.place.key ? -1 : 1))
      .map(({ task }) => ({ ...task, project, uid: `${project}/${task.id}` })),
  )
}

function placeOf(id: string): { key: string; number: number } {
  const dash = id.lastIndexOf('-')
  const number = dash === -1 ? NaN : Number(id.slice(dash + 1))
  return Number.isInteger(number) ? { key: id.slice(0, dash), number } : { key: id, number: 0 }
}
