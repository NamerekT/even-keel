import { notice, type Notice } from '../notice/notice.js'
import type { TaskMoved } from './card.js'
import type { TrackerLink } from './link.js'
import { numberIn, type Task, type TaskStatus } from './model.js'
import { TrackerRateLimited } from './rate-limit.js'

/** The most tasks one tracker answers a search with: the bar shows a few and "N more". */
export const SEARCH_LIMIT = 20
/** A shorter text finds too much to be worth a tracker's request. */
export const SEARCH_MIN = 2

/** A task the search bar found in a tracker, not in the page's state (BTN-2085). */
export interface FoundTask {
  /** The project it belongs to, by its GUID. */
  project: string
  id: string
  title: string
  status: TaskStatus
  milestone: string | null
  /** A task copied into another tracker: found by its old id, the page shows and opens the new one. */
  moved?: TaskMoved
}

export interface TaskSearch {
  tasks: FoundTask[]
  /** A tracker that did not search: its rate limit or a failure. The page shows what it found and these. */
  notices: Notice[]
}

export interface SearchDeps {
  /** Every project of Even Keel, for a search in no project. */
  projects(): readonly string[]
  /** The project's trackers: its own reader and its feeds'. */
  readers(project: string): readonly string[]
  linkOf(reader: string): TrackerLink | undefined
  /** The prefix of the reader's task ids (`APP` of `APP-12`). */
  prefixOf(reader: string): string
  /** The reader runs on a turned-off profile. */
  disabled?(reader: string): Notice | undefined
  /** The tasks the reader's poll holds: the page has them, the tracker is not asked. */
  readerTasks: { get(reader: string): readonly Task[] | undefined }
  /** The tasks of these projects copied into another tracker whose old id `text` is (the built-in tracker's copies). */
  moved?(text: string, projects: readonly string[]): Promise<FoundTask[]>
}

/**
 * The tasks whose title holds `text` or whose id or number it is, in `project` or in every project (BTN-2085): one
 * request to each tracker, the poll's tasks left out, since the page finds those itself. A tracker without `search` is
 * asked only for an exact id, and not at all when its poll holds it. A tracker's rate limit or failure leaves its tasks
 * out and says so in `notices`: the page shows what it found and why the rest is missing.
 */
export async function searchTasks(deps: SearchDeps, text: string, project: string | null): Promise<TaskSearch> {
  const needle = text.trim()
  if (needle.length < SEARCH_MIN && !/^\d+$/.test(needle.replace(/^#/, ''))) return { tasks: [], notices: [] }
  const projects = project === null ? deps.projects() : [project]
  const notices: Notice[] = []
  const lists = await Promise.all(
    projects.flatMap((owner) =>
      deps.readers(owner).map(async (reader): Promise<FoundTask[]> => {
        if (deps.disabled?.(reader) !== undefined) return []
        const link = deps.linkOf(reader)
        if (link === undefined) return []
        const held = new Set((deps.readerTasks.get(reader) ?? []).map((task) => task.id))
        const number = numberIn(needle, deps.prefixOf(reader))
        const exact = number === null ? null : `${deps.prefixOf(reader)}-${number}`
        // The text names a task the page holds: the page shows it, the tracker is not asked.
        if (exact !== null && held.has(exact)) return []
        try {
          const found = await link.aside(async (tracker) => {
            if (tracker.search !== undefined) return tracker.search(reader, needle, SEARCH_LIMIT)
            return exact === null ? [] : tracker.tasks([exact])
          }, `search ${reader}`)
          return found.filter((task) => !held.has(task.id)).map((task) => foundOf(owner, task))
        } catch (error) {
          const why = error instanceof Error ? error.message : String(error)
          console.warn(`search: ${link.name} did not search for ${reader}: ${why}`)
          notices.push(
            error instanceof TrackerRateLimited
              ? notice('search.rateLimited', {
                  tracker: link.name,
                  ...(error.until !== null && { minutes: Math.max(1, Math.ceil((error.until.getTime() - Date.now()) / 60_000)) }),
                })
              : notice('search.failed', { tracker: link.name }),
          )
          return []
        }
      }),
    ),
  )
  const moved = deps.moved === undefined ? [] : await deps.moved(needle, projects).catch(() => [])
  const byId = new Map<string, FoundTask>()
  for (const task of lists.flat()) byId.set(`${task.project} ${task.id}`, task)
  // A copy found by its old id wins over the old task the built-in tracker still answers with.
  for (const task of moved) byId.set(`${task.project} ${task.id}`, task)
  return { tasks: [...byId.values()], notices: unique(notices) }
}

function foundOf(project: string, task: Task): FoundTask {
  return { project, id: task.id, title: task.title, status: task.status, milestone: task.milestone?.label ?? null }
}

function unique(notices: readonly Notice[]): Notice[] {
  const seen = new Set<string>()
  return notices.filter((each) => {
    const key = JSON.stringify(each)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
