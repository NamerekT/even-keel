import { notice, type Notice } from '../notice/notice.js'
import type { TaskMoved } from './card.js'
import type { TrackerLink } from './link.js'
import { numberIn, parseTaskId, type Task, type TaskStatus } from './model.js'
import { TrackerRateLimited } from './rate-limit.js'
import { snippetOf } from './snippet.js'
import type { Searched } from './source.js'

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
  /**
   * Found by its description and not its title (BTN-2096): the piece of the description around the match, or its start
   * where it does not hold the text as typed; `null` — the tracker gives no text (Huly).
   */
  snippet?: string | null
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
  /** A feed's name in a notice (`feedLabel`: its project and key); none — the reader is a project's own tracker. */
  feedOf?(reader: string): string | undefined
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
 *
 * With `descriptions` (BTN-2096) a tracker with `search` matches the descriptions too, and a task the poll holds found
 * by its description alone comes back as well, with its `snippet`: the page has no descriptions. A tracker without
 * `search` stays on ids and says so (`search.titleOnly`).
 *
 * With `among` (BTN-2348, the backlog's search) only those tasks are wanted: each tracker is told its own, so the limit
 * cuts none of them off for the rest, and one that has none is not asked.
 */
export async function searchTasks(deps: SearchDeps, text: string, project: string | null, descriptions = false, among?: readonly string[]): Promise<TaskSearch> {
  const needle = text.trim()
  const bareNumber = /^\d+$/.test(needle.replace(/^#/, ''))
  if (needle.length < SEARCH_MIN && !bareNumber) return { tasks: [], notices: [] }
  const wanted = among && new Set(among)
  const projects = project === null ? deps.projects() : [project]
  const notices: Notice[] = []
  const lists = await Promise.all(
    projects.flatMap((owner) =>
      deps.readers(owner).map(async (reader): Promise<FoundTask[]> => {
        if (deps.disabled?.(reader) !== undefined) return []
        const link = deps.linkOf(reader)
        if (link === undefined) return []
        const mine = among?.filter((id) => parseTaskId(id)?.project === deps.prefixOf(reader))
        if (mine?.length === 0) return []
        const held = new Set((deps.readerTasks.get(reader) ?? []).map((task) => task.id))
        const number = numberIn(needle, deps.prefixOf(reader))
        const exact = number === null ? null : `${deps.prefixOf(reader)}-${number}`
        // The text names a task the page holds: the page shows it, the tracker is not asked. The backlog's search by a
        // bare number still asks: the number may stand in a description.
        if (exact !== null && held.has(exact) && !(mine !== undefined && bareNumber)) return []
        try {
          const found = await link.aside(async (tracker): Promise<Searched[]> => {
            if (tracker.search !== undefined) return tracker.search(reader, needle, SEARCH_LIMIT, descriptions, mine)
            if (descriptions) {
              const feed = deps.feedOf?.(reader)
              notices.push(notice('search.titleOnly', { tracker: link.name, ...(feed !== undefined && { feed }) }))
            }
            return exact === null || mine?.includes(exact) === false ? [] : (await tracker.tasks([exact])).map((task) => ({ task }))
          }, `search ${reader}`)
          return found.flatMap((each) => {
            const task = foundOf(owner, each, needle)
            return held.has(task.id) && task.snippet === undefined ? [] : [task]
          })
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
  const tasks = [...byId.values()]
  return { tasks: wanted ? tasks.filter((task) => wanted.has(task.id)) : tasks, notices: unique(notices) }
}

/** The found task; one whose title holds neither the text nor is named by it, found with a description, gets its `snippet`. */
function foundOf(project: string, { task, description }: Searched, needle: string): FoundTask {
  const found: FoundTask = { project, id: task.id, title: task.title, status: task.status, milestone: task.milestone?.label ?? null }
  const id = parseTaskId(task.id)
  const named = id !== null && numberIn(needle, id.project) === id.number
  if (description === undefined || named || task.title.toLocaleLowerCase().includes(needle.toLocaleLowerCase())) return found
  return { ...found, snippet: description === null ? null : snippetOf(description, needle) }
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
