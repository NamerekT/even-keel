import type { ChatCard } from '../../../src/chats/model.js'
import type { EvenKeelState } from '../../../src/state.js'
import { taskProject, waitingSessions } from '../state.js'
import type { Hit } from './match.js'

/**
 * What the empty field shows (BTN-2103), top down: the chats and sessions that work or wait, the picks of "Recent", the
 * tasks changed lately and, off a chip, the projects run lately.
 */
export type IdleKind = 'active' | 'recent' | 'changed' | 'launched'

export interface IdleGroup {
  kind: IdleKind
  hits: Hit[]
}

/** Rows of a group under "All", where every group fits without a scroll. */
export const IDLE_CAP = 4
/** Rows of a group on a kind's tab. */
export const IDLE_TAB_CAP = 8

export interface IdleInput {
  /** Every hit the bar has: the page's, the trackers' and the kept ones of "Recent". */
  hits: readonly Hit[]
  recent: readonly string[]
  active: readonly string[]
  changed: readonly string[]
  launched: readonly string[]
  /** The scope's and the tab's filter. */
  shown: (hit: Hit) => boolean
  /** Under "All": `IDLE_CAP` a group, else `IDLE_TAB_CAP`. */
  wide: boolean
  /** No chip: the projects run lately stand at the bottom. */
  projects: boolean
}

/** The groups in their order, a thing only in the topmost one it fits, an empty group left out. */
export function idleGroups(input: IdleInput): IdleGroup[] {
  const byId = new Map<string, Hit>()
  for (const hit of input.hits) if (!byId.has(hit.id)) byId.set(hit.id, hit)
  const cap = input.wide ? IDLE_CAP : IDLE_TAB_CAP
  const taken = new Set<string>()
  const lists: [IdleKind, readonly string[]][] = [
    ['active', input.active],
    ['recent', input.recent],
    ['changed', input.changed],
    ['launched', input.projects ? input.launched : []],
  ]
  return lists.flatMap(([kind, ids]) => {
    const hits: Hit[] = []
    for (const id of ids) {
      if (hits.length >= cap) break
      const hit = byId.get(id)
      if (hit === undefined || taken.has(id) || !input.shown(hit)) continue
      taken.add(id)
      hits.push(hit)
    }
    return hits.length === 0 ? [] : [{ kind, hits }]
  })
}

const ACTIVE_CHATS: readonly ChatCard['state'][] = ['waiting', 'working', 'starting']

/**
 * The hits of the chats and the task sessions that work or wait for an answer: those waiting first, then the last
 * whose turn was over or whom the user wrote to (`raisedAt`, BTN-2271): what a working one writes moves none.
 * Chats are only the projects whose page this tab opened, as `chatSource` has them.
 */
export function activeIds(state: EvenKeelState, chats: ReadonlyMap<string, readonly ChatCard[]>, now = new Date()): string[] {
  const waiting = new Set(waitingSessions(state.sessions, state.tasks, new Set(), now).map((view) => view.sessionId))
  const sessions = state.sessions.flatMap((view) =>
    waiting.has(view.sessionId) || (view.lamp === 'working' && view.ended !== true)
      ? [{ id: `session:${view.sessionId}`, waits: waiting.has(view.sessionId), at: Date.parse(view.raisedAt ?? view.startedAt) }]
      : [],
  )
  const cards = [...chats.entries()].flatMap(([project, list]) =>
    list.flatMap((chat) => (ACTIVE_CHATS.includes(chat.state) ? [{ id: `chat:${project}:${chat.id}`, waits: chat.state === 'waiting', at: Date.parse(chat.raisedAt) }] : [])),
  )
  return [...sessions, ...cards].sort((a, b) => Number(b.waits) - Number(a.waits) || b.at - a.at).map((each) => each.id)
}

/** The tasks of the state by their tracker's time of change, newest first; a task its tracker does not date is left out. */
export function changedIds(state: Pick<EvenKeelState, 'tasks'>): string[] {
  return state.tasks
    .flatMap((task) => (task.updatedAt === undefined ? [] : [{ id: `task:${task.project}:${task.id}`, at: Date.parse(task.updatedAt) }]))
    .sort((a, b) => b.at - a.at)
    .map((each) => each.id)
}

/**
 * The projects by their last session's start, newest first: the runs the state lists, the older ones `ranAt` names and
 * the live sessions. A project never run is left out, and so are chats, whose names are no project's tasks.
 */
export function launchedIds(state: EvenKeelState): string[] {
  const last = new Map<string, number>()
  const ran = (task: string, at: string) => {
    const project = taskProject(state, task)
    const ms = Date.parse(at)
    if (!state.projects.includes(project) || Number.isNaN(ms)) return
    last.set(project, Math.max(last.get(project) ?? 0, ms))
  }
  for (const [task, runs] of Object.entries(state.taskSessions)) for (const run of runs) ran(task, run.at)
  for (const [task, at] of Object.entries(state.ranAt ?? {})) ran(task, at)
  for (const view of state.sessions) ran(view.task, view.startedAt)
  return [...last.entries()].sort((a, b) => b[1] - a[1]).map(([project]) => `project:${project}`)
}
