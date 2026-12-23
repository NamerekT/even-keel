import type { EvenKeelState } from '../state.js'
import { pushStatus, type CiKind } from '../ci/model.js'
import { isCarryName } from '../chain/fix.js'
import { shownWork, type WorkInput } from '../shown-work.js'
import type { ChatRef } from '../chats/model.js'

export type EventsInput = Pick<EvenKeelState, 'ci' | 'mainCi' | 'fixes' | 'forwards'> &
  WorkInput & {
    chain: Pick<EvenKeelState['chain'], 'active'>
    config: {
      shared: { ci: { guard: boolean; kinds: readonly CiKind[] } }
      projects: Record<string, { ci: { guard: boolean; kinds: readonly CiKind[] }; repo?: string }>
    }
    /** The project chats the service keeps (BTN-2056): a chat's question goes under its project; absent — none known. */
    chats?: readonly ChatRef[]
  }

/**
 * Something that waits for a person, an entry of the event log when it comes (BTN-350): a chain held by the usage limit,
 * a running task its agent refused on the limit, a red main, a session that asks, a carry of a release held by a conflict, work left in the folder of a task out of
 * the chain. `key` tells one occurrence from the next; the service reads them, the page only shows the log.
 */
export type PageEvent =
  | { key: string; kind: 'limit'; project: string; until?: string }
  | { key: string; kind: 'hold'; project: string; task: string; credit: boolean }
  | { key: string; kind: 'red'; project: string; cis: CiKind[]; commit: string }
  | { key: string; kind: 'ciRed'; project: string; cis: CiKind[]; commit: string }
  | { key: string; kind: 'ask'; project: string | null; task: string }
  | { key: string; kind: 'chatAsk'; project: string; chat: string; name: string | null }
  | { key: string; kind: 'conflict'; project: string; into: string }
  | { key: string; kind: 'work'; project: string; task: string; path: string; files: number; ahead: number; backlog: boolean }

const short = (commit: string) => commit.slice(0, 7)

export function pageEvents(state: EventsInput): PageEvent[] {
  const events: PageEvent[] = []
  const red = (project: string, commit: string, blocks = true, ci?: CiKind) => {
    const key = `red|${project}|${short(commit)}`
    const existing = events.find((each) => each.key === key)
    if (existing?.kind === 'red' || existing?.kind === 'ciRed') {
      if (blocks) existing.kind = 'red'
      if (ci !== undefined && !existing.cis.includes(ci)) existing.cis.push(ci)
    } else events.push({ key, kind: blocks ? 'red' : 'ciRed', project, cis: ci === undefined ? [] : [ci], commit: short(commit) })
  }
  for (const chain of state.chain.active) {
    const { project, error } = chain
    // One stop on the limit is one event: its reset time comes from sources of different precision and may move (BTN-944).
    const limit = `limit|${project}`
    if (chain.limitUntil !== undefined) events.push({ key: limit, kind: 'limit', project, until: chain.limitUntil })
    else if (chain.modelWeek !== undefined) events.push({ key: limit, kind: 'limit', project })
    else if (chain.paused && error?.code === 'chain.limitSpent') events.push({ key: limit, kind: 'limit', project })
    // A stop Even Keel made itself (`overage`) is told by the launch log (`launchDraft`).
    const hold = chain.current?.limit
    if (hold !== undefined && hold.acted === null && hold.transient !== true && hold.overage === undefined) {
      const { task } = chain.current!
      events.push({ key: `hold|${project}|${task}|${hold.at}`, kind: 'hold', project, task, credit: hold.credit === true })
    }
    if (chain.paused && error !== null && /^(ci|check)\./.test(error.code) && 'commit' in error.params) red(project, String(error.params.commit))
  }
  for (const [project, views] of Object.entries(state.ci)) {
    const settings = state.config.projects[project]?.ci ?? state.config.shared.ci
    for (const view of views) {
      const current = view.current
      if (current === null || pushStatus(current.runs.map((each) => each.run)) !== 'failure') continue
      const counted = settings.guard && settings.kinds.includes(view.kind)
      if (counted && state.mainCi[project]?.judging === current.commit) continue
      red(project, current.commit, counted, view.kind)
    }
  }
  for (const [project, episodes] of Object.entries(state.fixes)) {
    // A carry's `red` is the head of the release it brings, not a red main (BTN-371).
    for (const open of episodes) if (open.end === null && open.red !== null && !isCarryName(open.id)) red(project, open.red)
  }
  for (const session of state.sessions) {
    if (!session.asking) continue
    // A second question of the same session is an entry of its own.
    const key = `ask|${session.sessionId}${session.ask?.id === undefined ? '' : `|${session.ask.id}`}`
    const chat = state.chats?.find((each) => each.id === session.task)
    if (chat !== undefined) {
      events.push({ key, kind: 'chatAsk', project: chat.project, chat: chat.id, name: chat.name })
      continue
    }
    const project = state.tasks.find((task) => task.id === session.task)?.project ?? null
    events.push({ key, kind: 'ask', project, task: session.task })
  }
  for (const [project, forward] of Object.entries(state.forwards)) {
    if (forward.hold?.code === 'forward.conflict' && !forward.agent) events.push({ key: `conflict|${project}|${forward.into}`, kind: 'conflict', project, into: forward.into })
  }
  for (const [project, works] of Object.entries(state.works)) {
    const backlog = state.chain.projects[project]?.backlog ?? []
    for (const task of Object.keys(works)) {
      const work = shownWork(state, project, task)
      if (work !== null) events.push({ key: `work|${project}|${task}`, kind: 'work', project, task, path: work.path, files: work.files, ahead: work.ahead, backlog: backlog.includes(task) })
    }
  }
  return events
}
