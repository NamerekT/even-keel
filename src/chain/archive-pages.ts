import type { ArchivePage } from '../state.js'
import type { TrackerLink } from '../tracker/link.js'
import { isLeaf, type Task } from '../tracker/model.js'
import { isTerminal, outsideReason, ownsMilestone, type ChainRules } from './rules.js'

/** The tasks of one page of the "Outside the chain" archive, as the page unfolds it. */
export const ARCHIVE_PAGE = 16
/** The tasks of one page of the chain's archive: four presses of it, so the page has the next ones ahead (BTN-2111). */
export const ARCHIVE_LOAD = 64
/** The most a tracker is asked for in one request. */
export const REQUEST_LIMIT = 100
/** Requests for one page, before it comes back short, or empty, with a cursor. */
const REFILLS = 4
/** Requests while looking for the task a link opens, before giving up on it. */
const FOCUS_REQUESTS = 50

export interface ArchivePagesDeps {
  /** The project's readers in order: the project, then its feeds. */
  readers: (project: string) => string[]
  linkOf: (reader: string) => Pick<TrackerLink, 'run'> | undefined
  rulesOf: (reader: string) => ChainRules
  /** The ids of the project's tasks the page already has in the state, open and closed. */
  shown: (project: string) => ReadonlySet<string>
}

interface Cursor {
  /** The reader's index. */
  r: number
  /** The tracker's cursor within the reader; `null` — its first page. */
  a: string | null
  /** How many tasks of the tracker's page at `a` an earlier page already went through (BTN-1972); absent — none. */
  s?: number
}

/**
 * `archive/page` (BTN-1445): the project's closed tasks of any milestone and age past `after`, the readers one by one.
 * A page is `ARCHIVE_LOAD` tasks the state does not hold, fewer only when the trackers end or after `REFILLS` requests.
 * With `focus` it pages on until that task is among them.
 */
export async function archivePage(deps: ArchivePagesDeps, project: string, after: string | null, focus?: string): Promise<ArchivePage> {
  const shown = deps.shown(project)
  return closedPages(deps, project, after, {
    rulesOf: deps.rulesOf,
    keeps: (rules, task) => !shown.has(task.id) && ofChain(rules, task),
    limit: REQUEST_LIMIT,
    page: ARCHIVE_LOAD,
    ...(focus !== undefined && { focus }),
  })
}

/**
 * Whether a closed task is the chain's archive's. A canceled task or a duplicate, or one an excluding label or a left-out
 * milestone keeps out, is no work of the chain: the "Outside the chain" archive has it (BTN-1972, BTN-2000).
 */
function ofChain(rules: ChainRules, task: Task): boolean {
  return isLeaf(task) && task.status.category !== 'Lost' && outsideReason(rules, task)?.reason !== 'label' && ownsMilestone(rules, task)
}

export interface ArchiveHasDeps extends Pick<ArchivePagesDeps, 'readers' | 'linkOf' | 'rulesOf'> {
  /** The reader a task of the project came by. */
  readerFor: (project: string, task: string) => string
}

/**
 * `archive/has` (BTN-2111): those of these tasks, ones that just left the state, that are the chain's archive's, as the
 * tracker has them now: the page may have seen one only open (BTN-2189). The page has gone past their place by then and
 * no page brings them; one that was canceled, deleted, moved to another project or reopened, got an excluding label or
 * subtasks left for elsewhere. A reader without `closedPage` pages no archive, so its tasks are none.
 */
export async function archiveHas(deps: ArchiveHasDeps, project: string, ids: readonly string[]): Promise<Task[]> {
  const found = await Promise.all(
    deps.readers(project).map(async (reader) => {
      const own = ids.filter((id) => deps.readerFor(project, id) === reader)
      const link = own.length === 0 ? undefined : deps.linkOf(reader)
      if (link === undefined) return []
      const rules = deps.rulesOf(reader)
      const tasks = await link.run(async (tracker) => (tracker.closedPage === undefined ? [] : await tracker.tasks(own)))
      // A tracker may follow a moved task to its new key.
      return tasks.filter((task) => own.includes(task.id) && isTerminal(rules, task.status) && ofChain(rules, task))
    }),
  )
  return found.flat()
}

export interface ClosedScan {
  /** The rules a reader's closed tasks are asked by. */
  rulesOf: (reader: string) => ChainRules
  /** Which of a page's tasks the answer keeps. */
  keeps: (rules: ChainRules, task: Task) => boolean
  /** How many tasks one request asks the tracker for. */
  limit: number
  /**
   * The tasks of a page (BTN-1972): asked on until that many are kept, the page cut there and its cursor pointing inside
   * the tracker's page.
   */
  page: number
  /** Asked on past a full page until this task is kept too; the page ends right behind it. */
  focus?: string
}

/**
 * A page of the project's closed tasks the scan keeps, past `after`, the readers one by one: a request that keeps too few
 * is asked again, up to `REFILLS` times, and then the page comes back short, or empty, with a cursor.
 */
export async function closedPages(deps: Pick<ArchivePagesDeps, 'readers' | 'linkOf'>, project: string, after: string | null, scan: ClosedScan): Promise<ArchivePage> {
  const readers = deps.readers(project)
  const { focus, page: size } = scan
  let cursor: Cursor | null = after === null ? { r: 0, a: null } : parseCursor(after)
  const tasks: Task[] = []
  const full = () => tasks.length >= size && (focus === undefined || tasks.some((task) => task.id === focus))
  let requests = 0
  while (cursor !== null && cursor.r < readers.length) {
    const at: Cursor = cursor
    const reader = readers[at.r]!
    const link = deps.linkOf(reader)
    const rules = scan.rulesOf(reader)
    const page = link === undefined ? null : await link.run(async (tracker) => (tracker.closedPage === undefined ? null : await tracker.closedPage(reader, rules, { after: at.a, limit: scan.limit })))
    requests += 1
    const read = page?.tasks ?? []
    let through = Math.min(at.s ?? 0, read.length)
    while (through < read.length && !full()) {
      const task = read[through]!
      through += 1
      if (scan.keeps(rules, task) && !tasks.some((each) => each.id === task.id)) tasks.push(task)
    }
    cursor = through < read.length ? { r: at.r, a: at.a, s: through } : page !== null && page.next !== null ? { r: at.r, a: page.next } : { r: at.r + 1, a: null }
    if (full() || requests >= (focus === undefined ? REFILLS : FOCUS_REQUESTS)) break
  }
  return { tasks, next: cursor === null || cursor.r >= readers.length ? null : JSON.stringify(cursor) }
}

function parseCursor(text: string): Cursor | null {
  try {
    const parsed = JSON.parse(text) as Partial<Cursor>
    if (typeof parsed.r !== 'number' || (typeof parsed.a !== 'string' && parsed.a !== null)) return null
    return typeof parsed.s === 'number' && parsed.s > 0 ? { r: parsed.r, a: parsed.a, s: parsed.s } : { r: parsed.r, a: parsed.a }
  } catch {
    return null
  }
}
