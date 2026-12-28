import type { Notice } from '../../../src/notice/notice.js'
import type { ProjectColor } from '../../../src/projects/colors.js'
import { entriesOf, type ProjectFolder } from '../../../src/projects/folders.js'
import type { ActiveChainView, EvenKeelState } from '../../../src/state.js'
import { completionNotices } from '../completion.js'
import { say } from '../i18n/index.js'
import { lanesOf } from '../lanes.js'
import { errorMark, notDismissed } from '../layout/NoticeButtons.js'
import { foldLanes } from '../pages/homeRows.js'
import { offProfile, readingTasks } from '../pages/profileOff.js'
import { unreadWhy } from '../pages/trackerDown.js'
import { type BlockLamp, cardTask, chainStatus, projectLabel, projectName, projectSlot } from '../state.js'
import { type ChainWait, chainWaits, waitHasFix } from '../waits.js'

/** `ready` — it stands with tasks to start, `none` — nothing to start, `queued` — its place in the queue stands instead, `awaiting` — it waits for new tasks. */
export type RailLamp = BlockLamp | 'ready' | 'none' | 'queued' | 'awaiting'

/** The one word after the task's key; the error of a pause and an error beside the work are in its tip. */
export type TaskNote =
  | { kind: 'question' }
  | { kind: 'paused'; error: string | null }
  | { kind: 'error'; error: string }
  | { kind: 'limit'; until: string | null }
  | { kind: 'wait'; wait: ChainWait }

/** What a row says under the project's name. */
export type RailLine =
  | { kind: 'task'; task: string; title: string | null; rest: string[]; note: TaskNote | null }
  | { kind: 'wait'; wait: ChainWait }
  | { kind: 'queued'; place: number }
  | { kind: 'error'; why: string }
  | { kind: 'ready'; count: number }
  | { kind: 'chat'; at: string }
  | { kind: 'paused'; error: string | null }
  | { kind: 'starting' | 'reading' | 'none' | 'awaiting' }

export interface RailRow {
  project: string
  key: string
  name: string | null
  slot: ProjectColor | null
  lamp: RailLamp
  line: RailLine
  chats: { count: number; tone: 'waiting' | 'unread' } | null
  /** Something in the project waits for the person. */
  calls: boolean
  /** Its chain runs, stands paused or is queued. */
  busy: boolean
  test: boolean
}

export interface RailView {
  rows: RailRow[]
  /** The projects where nothing has moved for `QUIET_DAYS`. Kept apart from the rows: a move that changes no row draws none. */
  quiet: string[]
  folders: ProjectFolder[]
}

const QUIET_DAYS = 14
const DAY = 86_400_000

/** The rail's own part of the state (`docs/web/rail.md`), plain data: a row is drawn again only when its data changed. */
export function railView(state: EvenKeelState, now: Date): RailView {
  const rows = state.projects.map((project) => rowOf(state, project))
  const quiet = rows.filter((row) => {
    const movedAt = state.pulse?.[row.project]?.movedAt
    return movedAt !== undefined && !row.busy && !row.calls && row.chats === null && now.getTime() - Date.parse(movedAt) > QUIET_DAYS * DAY
  })
  return { rows, quiet: quiet.map((row) => row.project), folders: state.folders ?? [] }
}

function rowOf(state: EvenKeelState, project: string): RailRow {
  const name = projectName(state, project)
  const pulse = state.pulse?.[project]
  const { lamp, line, calls } = workOf(state, project)
  return {
    project,
    key: name === null ? projectLabel(state, project) : (state.projectKeys[project] ?? project),
    name,
    slot: projectSlot(state, project),
    lamp,
    line,
    chats: pulse === undefined ? null
      : pulse.waiting > 0 ? { count: pulse.waiting, tone: 'waiting' }
      : pulse.unread > 0 ? { count: pulse.unread, tone: 'unread' }
      : null,
    calls: calls || (pulse?.waiting ?? 0) > 0,
    busy: chainStatus(state.chain, project).kind !== 'idle',
    test: state.config.projects[project]?.testProject === true && project !== state.demo?.project,
  }
}

type Work = Pick<RailRow, 'lamp' | 'line' | 'calls'>

function workOf(state: EvenKeelState, project: string): Work {
  const status = chainStatus(state.chain, project)
  const refused = refusedClose(state, project)
  if (status.kind !== 'running' && status.kind !== 'paused' && refused !== null) return { lamp: 'error', line: { kind: 'error', why: refused }, calls: true }
  if (status.kind === 'queued') return { lamp: 'queued', line: { kind: 'queued', place: status.position }, calls: false }
  if (status.kind === 'awaiting') return { lamp: 'awaiting', line: { kind: 'awaiting' }, calls: false }
  if (status.kind === 'idle') return idleWork(state, project)
  const waits = chainWaits(state, project)
  const wait = waits.find(waitHasFix) ?? waits[0]
  const fixable = wait !== undefined && waitHasFix(wait)
  const lamps = new Map(lanesOf(state.chain, project).map((lane) => [lane, laneLamp(state, project, lane)]))
  const lanes = foldLanes([...lamps.keys()], (lane) => lamps.get(lane))
  if (lanes === null) {
    if (status.kind === 'paused') return { lamp: status.error === null ? 'stopped' : 'error', line: { kind: 'paused', error: sayOrNull(status.error) }, calls: status.error !== null }
    if (refused !== null) return { lamp: 'error', line: { kind: 'error', why: refused }, calls: true }
    return { lamp: 'working', line: wait === undefined ? { kind: 'starting' } : { kind: 'wait', wait }, calls: fixable }
  }
  const { first, rest } = lanes
  const lamp = lamps.get(first)!
  const task = first.current!.task
  return {
    lamp,
    line: {
      kind: 'task',
      task,
      title: cardTask(state, project, first)?.title ?? null,
      rest: rest.map((lane) => lane.current!.task),
      note: noteOf(first, lamp, fixable ? wait : undefined, refused),
    },
    calls: fixable || refused !== null || (status.kind === 'paused' && status.error !== null) || [...lamps.values()].some((each) => each === 'waiting' || each === 'error'),
  }
}

/** The lamp of a lane's task; one just launched has no session yet and is at work all the same. */
function laneLamp(state: EvenKeelState, project: string, lane: ActiveChainView): BlockLamp {
  if (lane.paused && lane.error !== null) return 'error'
  const lamp = lane.current === null ? 'ahead' : (cardTask(state, project, lane)?.lamp ?? 'ahead')
  if (lamp !== 'ahead' && lamp !== 'backlog') return lamp
  return lane.paused ? 'stopped' : 'working'
}

const sayOrNull = (error: Notice | null) => (error === null ? null : say(error))

/** A task its tracker refused to close, as the project page tells it, until "Got it" there. */
function refusedClose(state: EvenKeelState, project: string): string | null {
  if (offProfile(state, project) !== null) return null
  const refused = completionNotices(state, project).find((each) => notDismissed(state, errorMark(each.code, project), JSON.stringify(each)))
  return refused === undefined ? null : say(refused)
}

function noteOf(lane: ActiveChainView, lamp: BlockLamp, wait: ChainWait | undefined, refused: string | null): TaskNote | null {
  if (lamp === 'waiting') return { kind: 'question' }
  if (lane.paused) return { kind: 'paused', error: sayOrNull(lane.error) }
  if (refused !== null) return { kind: 'error', error: refused }
  if (lamp === 'limit') return { kind: 'limit', until: lane.current?.limit?.resetsAt ?? null }
  return wait === undefined ? null : { kind: 'wait', wait }
}

/** A project whose chain stands: its tasks to start, else its chats. A profile turned off is a choice: no error, nothing to start. */
function idleWork(state: EvenKeelState, project: string): Work {
  const order = state.chain.projects[project]
  if (offProfile(state, project) === null) {
    const down = order === undefined ? unreadWhy(state.trackers.find((each) => each.projects.includes(project))) : null
    if (down !== null) return { lamp: 'error', line: { kind: 'error', why: down.why }, calls: false }
    if (order != null && order.error !== null) return { lamp: 'error', line: { kind: 'error', why: say(order.error) }, calls: true }
    const held = new Set([...(state.chain.skipped[project] ?? []), ...(order?.waiting ?? [])])
    const count = order?.order.filter((task) => !held.has(task)).length ?? 0
    if (count > 0 && readingTasks(state, project)) return { lamp: 'none', line: { kind: 'reading' }, calls: false }
    if (count > 0) return { lamp: 'ready', line: { kind: 'ready', count }, calls: false }
  }
  const at = state.pulse?.[project]?.chatAt
  return { lamp: 'none', line: at !== undefined ? { kind: 'chat', at } : { kind: order === undefined ? 'reading' : 'none' }, calls: false }
}

/** A folder in its one place of the list, with the rows of its projects. */
export interface RailFolderItem {
  folder: ProjectFolder
  rows: RailRow[]
}

export type RailItem = RailRow | RailFolderItem

export const isFolder = (item: RailItem): item is RailFolderItem => 'folder' in item

export interface RailGroups {
  main: RailItem[]
  quiet: RailRow[]
  test: RailRow[]
}

/**
 * The rows by the parts of the list; `lifted` — the projects that stand in the main part though they belong under a fold.
 * A folder is in the main part with all its projects, quiet and test ones too.
 */
export function railGroups(rows: readonly RailRow[], quiet: readonly string[], lifted: readonly string[], folders: readonly ProjectFolder[] = []): RailGroups {
  const groups: RailGroups = { main: [], quiet: [], test: [] }
  const byProject = new Map(rows.map((row) => [row.project, row]))
  for (const entry of entriesOf([...byProject.keys()], folders)) {
    if (typeof entry !== 'string') {
      groups.main.push({ folder: entry, rows: entry.projects.map((project) => byProject.get(project)!) })
      continue
    }
    const row = byProject.get(entry)!
    const fold = row.test ? 'test' : quiet.includes(entry) ? 'quiet' : 'main'
    if (lifted.includes(entry) || fold === 'main') groups.main.push(row)
    else groups[fold].push(row)
  }
  return groups
}

/** The folder's lamps by what comes first: an error, then work, then ready to start. */
const LAMPS: readonly RailLamp[] = ['error', 'waiting', 'working', 'handoff', 'limit', 'ready', 'stopped']

export interface FolderSummary {
  lamp: RailLamp
  chats: RailRow['chats']
  /** How many of its projects have a task at work. */
  busy: number
  /** The first task that asks the person. */
  ask: { project: string; task: string } | null
  calls: boolean
  /** All its projects are quiet. */
  still: boolean
}

export function folderSummary(rows: readonly RailRow[], quiet: readonly string[]): FolderSummary {
  const count = (tone: 'waiting' | 'unread') => rows.reduce((sum, { chats }) => sum + (chats?.tone === tone ? chats.count : 0), 0)
  const waiting = count('waiting')
  const unread = count('unread')
  const asking = rows.find((row) => row.line.kind === 'task' && row.line.note?.kind === 'question')
  return {
    lamp: LAMPS.find((lamp) => rows.some((row) => row.lamp === lamp)) ?? 'none',
    chats: waiting > 0 ? { count: waiting, tone: 'waiting' } : unread > 0 ? { count: unread, tone: 'unread' } : null,
    busy: rows.filter((row) => row.line.kind === 'task' && (row.lamp === 'working' || row.lamp === 'waiting')).length,
    ask: asking?.line.kind === 'task' ? { project: asking.project, task: asking.line.task } : null,
    calls: rows.some((row) => row.calls),
    still: rows.every((row) => quiet.includes(row.project)),
  }
}
