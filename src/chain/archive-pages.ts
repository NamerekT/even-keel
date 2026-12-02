import type { ArchivePage } from '../state.js'
import type { TrackerLink } from '../tracker/link.js'
import { isLeaf, type Task } from '../tracker/model.js'
import { outsideReason, ownsMilestone, type ChainRules } from './rules.js'

/** The tasks of one page of the archive, as the page unfolds it. */
export const ARCHIVE_PAGE = 16
/** The most a tracker is asked for in one request. */
export const REQUEST_LIMIT = 100
/** Requests for one page whose tasks are all in the state already, before the page comes back empty with a cursor. */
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
 * The tasks the state holds are left out, so a request asks the tracker for a page plus those; a page they fill whole is
 * asked again, up to `REFILLS` times. With `focus` it pages on until that task is among them.
 */
export async function archivePage(deps: ArchivePagesDeps, project: string, after: string | null, focus?: string): Promise<ArchivePage> {
  const shown = deps.shown(project)
  return closedPages(deps, project, after, {
    rulesOf: deps.rulesOf,
    // A canceled task or a duplicate, or one an excluding label or a left-out milestone keeps out, is no work of the
    // chain: the "Outside the chain" archive has it (BTN-1972, BTN-2000).
    keeps: (rules, task) => !shown.has(task.id) && isLeaf(task) && task.status.category !== 'Lost' && outsideReason(rules, task)?.reason !== 'label' && ownsMilestone(rules, task),
    limit: Math.min(REQUEST_LIMIT, ARCHIVE_PAGE + shown.size),
    ...(focus !== undefined && { focus }),
  })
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
   * the tracker's page; absent — the page is every kept task of the first request that keeps any.
   */
  page?: number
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
    while (through < read.length && (size === undefined || tasks.length < size)) {
      const task = read[through]!
      through += 1
      if (scan.keeps(rules, task) && !tasks.some((each) => each.id === task.id)) tasks.push(task)
    }
    cursor = through < read.length ? { r: at.r, a: at.a, s: through } : page !== null && page.next !== null ? { r: at.r, a: page.next } : { r: at.r + 1, a: null }
    const found = focus === undefined || tasks.some((task) => task.id === focus)
    const full = size === undefined ? tasks.length > 0 : tasks.length >= size
    if ((full && found) || requests >= (focus === undefined ? REFILLS : FOCUS_REQUESTS)) break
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
