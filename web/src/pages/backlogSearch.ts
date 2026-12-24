import type { Task } from '../../../src/tracker/model.js'
import { searchWords } from '../ui/foundPieces.js'
import { runSearchText, type RunLook } from '../ui/runLabel.js'

/** How many backlog rows show at first and how many each "More" adds (BTN-982). */
export const BACKLOG_PAGE = 50

const haystack = (task: Task, run: RunLook | null): string =>
  [task.id, task.title, run === null ? '' : runSearchText(run), task.milestone?.label ?? ''].join('\n').toLowerCase()

/**
 * The backlog's tasks a search keeps, in the order given: each word of the query, case aside, is somewhere in the key,
 * the title, the run the card set (its profile and account by name) or the milestone's name. A blank query keeps them all.
 * `described` — the tasks the tracker found by their descriptions (BTN-2348), kept too.
 */
export function searchBacklog(tasks: readonly Task[], query: string, runOf: (task: string) => RunLook | null, described?: { has(task: string): boolean }): Task[] {
  const words = searchWords(query)
  if (words.length === 0) return [...tasks]
  return tasks.filter((task) => {
    if (described?.has(task.id) === true) return true
    const text = haystack(task, runOf(task.id))
    return words.every((word) => text.includes(word))
  })
}

/** The rows shown after a press of "More": one page more, never past the list. */
export const nextLimit = (limit: number, total: number): number => Math.min(limit + BACKLOG_PAGE, Math.max(limit, total))
