import type { Notice } from '../../../src/notice/notice.js'
import type { EvenKeelState } from '../../../src/state.js'
import type { FoundTask, TaskSearch } from '../../../src/tracker/search.js'
import { projectPath } from '../state.js'
import { latin, type Hit } from './match.js'

/** The pause in typing before the bar asks the trackers (BTN-2085). */
export const REMOTE_PAUSE_MS = 300
/** The shortest query the trackers are asked for; a bare number is enough. */
export const REMOTE_MIN = 2

/** What the trackers answered for the query on screen: `waiting` until the last asked text is answered. */
export interface RemoteAnswer {
  text: string
  waiting: boolean
  tasks: FoundTask[]
  notices: Notice[]
}

export const NO_ANSWER: RemoteAnswer = { text: '', waiting: false, tasks: [], notices: [] }

/** The text the trackers get: a key typed in the Russian layout goes in Latin (`ФИС-6` → `ABC-6`); `null` — too short to ask. */
export function remoteText(query: string): string | null {
  const text = query.trim()
  const bare = text.replace(/^#/, '')
  if (text.length < REMOTE_MIN && !/^\d+$/.test(bare)) return null
  const key = latin(bare)
  return /^[a-z][a-z0-9_]*-\d+$/.test(key) && key !== bare.toLowerCase() ? key.toUpperCase() : text
}

/**
 * Whether a tracker of the scope searches descriptions (BTN-2096): the project's own or any of its feeds' (`projects` of a
 * tracker are readers: project and feed ids); no project in scope — any tracker. The "Search descriptions" switch shows
 * only then.
 */
export function describable(state: Pick<EvenKeelState, 'trackers' | 'config'>, project: string | null): boolean {
  const readers = project === null ? null : [project, ...(state.config.feeds[project] ?? []).map((feed) => feed.id)]
  return state.trackers.some((tracker) => tracker.searches === true && (readers === null || tracker.projects.some((each) => readers.includes(each))))
}

export type Ask = (text: string, project: string | null, descriptions: boolean, signal: AbortSignal) => Promise<TaskSearch>

/**
 * The bar's requests to the trackers: a query goes after a pause in typing, a newer one cancels the one in flight, and
 * an answer to an older text never overwrites a newer one. `onAnswer` gets every change of what is on screen.
 */
export class RemoteSearch {
  private timer: ReturnType<typeof setTimeout> | undefined
  private controller: AbortController | undefined
  private asked = 0
  private answer: RemoteAnswer = NO_ANSWER

  constructor(
    private readonly ask: Ask,
    private readonly onAnswer: (answer: RemoteAnswer) => void,
    private readonly pause = REMOTE_PAUSE_MS,
  ) {}

  /** The bar's query changed: `null` text clears the answer and asks nothing; `descriptions` — the switch (BTN-2096). */
  query(text: string | null, project: string | null, descriptions = false): void {
    clearTimeout(this.timer)
    this.controller?.abort()
    this.controller = undefined
    const id = ++this.asked
    if (text === null) return this.show(NO_ANSWER)
    // The last answer stays while the next is awaited: the bar matches it against the new query, so the rows do not blink.
    this.show({ text, waiting: true, tasks: this.answer.tasks, notices: [] })
    this.timer = setTimeout(() => {
      const controller = new AbortController()
      this.controller = controller
      this.ask(text, project, descriptions, controller.signal).then(
        (found) => id === this.asked && this.show({ text, waiting: false, tasks: found.tasks, notices: found.notices }),
        () => id === this.asked && !controller.signal.aborted && this.show({ text, waiting: false, tasks: [], notices: [] }),
      )
    }, this.pause)
  }

  stop(): void {
    clearTimeout(this.timer)
    this.controller?.abort()
    this.asked++
  }

  private show(answer: RemoteAnswer): void {
    this.answer = answer
    this.onAnswer(answer)
  }
}

const isClosed = (task: FoundTask) => task.status.category === 'Won' || task.status.category === 'Lost'

/** A task a tracker found as the bar's row: a copied one under its new key, found by the old one too. */
export function remoteHit(task: FoundTask): Hit {
  const key = task.moved?.key ?? task.id
  return {
    id: `task:${task.project}:${key}`,
    kind: 'task',
    project: task.project,
    key,
    ...(task.moved !== undefined && { aliases: [task.id] }),
    title: task.title,
    ...(task.snippet !== undefined && { snippet: task.snippet }),
    facts: [task.status.name, ...(task.milestone === null ? [] : [task.milestone])],
    closed: isClosed(task),
    href: `${projectPath(task.project)}?task=${encodeURIComponent(key)}`,
    open: { kind: 'card', task: key },
  }
}

/**
 * The page's hits with the trackers' added: a task the page holds stays the page's, taking the old id of a copy found by
 * it and the piece of its description (BTN-2096); the rest go after the page's.
 */
export function withRemote(hits: readonly Hit[], found: readonly FoundTask[]): Hit[] {
  if (found.length === 0) return [...hits]
  const merged = hits.map((hit) => ({ ...hit }))
  const byId = new Map(merged.map((hit) => [hit.id, hit]))
  for (const task of found) {
    const hit = remoteHit(task)
    const held = byId.get(hit.id)
    if (held === undefined) {
      byId.set(hit.id, hit)
      merged.push(hit)
      continue
    }
    if (hit.aliases !== undefined) held.aliases = [...new Set([...(held.aliases ?? []), ...hit.aliases])]
    if (hit.snippet !== undefined) held.snippet = hit.snippet
  }
  return merged
}
