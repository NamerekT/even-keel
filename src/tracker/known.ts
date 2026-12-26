import { isTaskId } from '../stats/model.js'
import type { TaskControlDeps } from './control.js'
import type { TrackerLink } from './link.js'

/** The most keys one call checks: a chat's feed names far fewer, and a longer list is no page's. */
export const KNOWN_LIMIT = 500

export type KnownDeps = Pick<TaskControlDeps, 'configuredProject' | 'linkFor' | 'readerFor' | 'readerTasks' | 'disabled' | 'nowOf'>

/**
 * Which of these keys name a task some tracker of Even Keel has, open or closed (BTN-2027): the chat makes only those
 * buttons that open a card. A key the reader's poll already holds needs no call; the rest go to each tracker as one
 * `tasks` call for all of its keys, never a call a key. A tracker that fails or is turned off answers none of its keys.
 * A former name of a task (BTN-1294) opens its card too, and is known with no call.
 */
export async function knownTasks(deps: KnownDeps, tasks: readonly string[]): Promise<string[]> {
  const found = await knownTitles(deps, tasks)
  return [...new Set(tasks)].filter((task) => found.has(task))
}

/** The same keys with the titles of their tasks (BTN-2523); a former name has none here. */
export async function knownTitles(deps: KnownDeps, tasks: readonly string[]): Promise<Map<string, string | null>> {
  const found = new Map<string, string | null>()
  const asked = new Map<string, { link: TrackerLink; ids: string[] }>()
  for (const task of new Set(tasks)) {
    if (!isTaskId(task)) continue
    const project = deps.configuredProject(task)
    if (project === undefined) {
      if (((await deps.nowOf?.(task)) ?? null) !== null) found.set(task, null)
      continue
    }
    const reader = deps.readerFor(project, task)
    if (deps.disabled?.(reader) !== undefined) continue
    const held = deps.readerTasks.get(reader)?.find((each) => each.id === task)
    if (held !== undefined) {
      found.set(task, held.title)
      continue
    }
    const group = asked.get(reader)
    if (group !== undefined) {
      group.ids.push(task)
      continue
    }
    const link = deps.linkFor(project, task)
    if (link !== undefined) asked.set(reader, { link, ids: [task] })
  }
  await Promise.all(
    [...asked.values()].map(async ({ link, ids }) => {
      try {
        const wanted = new Set(ids)
        for (const each of await link.page((tracker) => tracker.tasks(ids))) if (wanted.has(each.id)) found.set(each.id, each.title)
      } catch (error) {
        console.warn(`known tasks: ${link.name} did not answer for ${ids.length} keys: ${error instanceof Error ? error.message : String(error)}`)
      }
    }),
  )
  return found
}
