import { describe, expect, it } from 'vitest'
import { notice, textNotice } from '../../../src/notice/notice.js'
import type { ActiveChainView, EvenKeelState, ProjectPulse, SessionView } from '../../../src/state.js'
import { fakeState } from '../live/fakeState.js'
import { folderSummary, isFolder, railGroups, railView, type RailFolderItem, type RailRow } from './railRows.js'

const NOW = new Date('2026-12-26T12:00:00.000Z')
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString()

const FAKE = fakeState('live', false, 0, [], null, null, null)

/** The fake's four projects (ABC, DEMO, XYZ, OPS) with nothing running and no chats. */
function base(chain: Partial<EvenKeelState['chain']> = {}, rest: Partial<EvenKeelState> = {}): EvenKeelState {
  const state = FAKE
  const chains = { ...state.chain, active: [], queue: [], skipped: {}, landings: {}, ...chain }
  return { ...state, sessions: [], taskSessions: {}, trackers: [], packages: { ...state.packages, gateway: null, projects: {} }, pulse: {}, ...rest, chain: chains }
}

const lane = (project: string, task: string | null, extra: Partial<ActiveChainView> = {}): ActiveChainView => ({
  project,
  current: task === null ? null : { task, sessionId: `session-${task}`, since: daysAgo(0) },
  paused: false,
  error: null,
  ...extra,
})

const session = (task: string, lamp: SessionView['lamp']): SessionView =>
  ({ ...FAKE.sessions.find((each) => each.task === 'ABC-5')!, task, sessionId: `session-${task}`, lamp, checkpoint: false, waitingFor: null, asking: lamp === 'waiting' })

const pulse = (part: Partial<ProjectPulse> = {}): ProjectPulse => ({ waiting: 0, unread: 0, movedAt: daysAgo(0), ...part })

const rowOf = (state: EvenKeelState, project: string): RailRow => railView(state, NOW).rows.find((each) => each.project === project)!

describe('railView', () => {
  it('names a project by its key and name, in the order of the state', () => {
    const state = base()
    const { rows } = railView({ ...state, projects: ['OPS', 'ABC'] }, NOW)
    expect(rows.map((row) => row.project)).toEqual(['OPS', 'ABC'])
    expect(rows[1]).toMatchObject({ key: state.projectKeys.ABC, name: state.config.projects.ABC!.name })
  })

  it('shows the task at work, the other lanes as the rest', () => {
    const row = rowOf(base({ active: [lane('ABC', 'ABC-5'), lane('ABC', 'ABC-6')] }, { sessions: [session('ABC-5', 'working'), session('ABC-6', 'working')] }), 'ABC')
    expect(row).toMatchObject({ lamp: 'working', line: { kind: 'task', task: 'ABC-5', rest: ['ABC-6'], note: null }, calls: false, busy: true })
  })

  it('lights a task just launched as working, not as one ahead', () => {
    expect(rowOf(base({ active: [lane('ABC', 'ABC-5')] }), 'ABC').lamp).toBe('working')
  })

  it('puts the lane that asks first and calls the person', () => {
    const row = rowOf(base({ active: [lane('ABC', 'ABC-5'), lane('ABC', 'ABC-6')] }, { sessions: [session('ABC-5', 'working'), session('ABC-6', 'waiting')] }), 'ABC')
    expect(row).toMatchObject({ lamp: 'waiting', line: { task: 'ABC-6', rest: ['ABC-5'], note: { kind: 'question' } }, calls: true })
  })

  it('says a pause with an error in red and calls', () => {
    const row = rowOf(base({ active: [lane('ABC', 'ABC-5', { paused: true, error: textNotice('broken') })] }), 'ABC')
    expect(row).toMatchObject({ lamp: 'error', line: { task: 'ABC-5', note: { kind: 'paused', error: 'broken' } }, calls: true })
  })

  it('says a refused close of an open task until it is closed with "Got it"', () => {
    const open = FAKE.tasks.find((each) => each.project === 'ABC' && each.id === 'ABC-5')!
    const refused = notice('tracker.completeRefused', { task: open.id, status: 'Done' } as never)
    const trackers = [{ ...FAKE.trackers[0]!, projects: ['ABC'], health: { state: 'live', lastOkAt: null, error: null }, completionFailures: { ABC: [refused] } }] as unknown as EvenKeelState['trackers']
    const idle = rowOf(base({}, { trackers }), 'ABC')
    expect(idle).toMatchObject({ lamp: 'error', line: { kind: 'error' }, calls: true })
    const busy = rowOf(base({ active: [lane('ABC', 'ABC-6')] }, { trackers, sessions: [session('ABC-6', 'working')] }), 'ABC')
    expect(busy).toMatchObject({ lamp: 'working', line: { task: 'ABC-6', note: { kind: 'error' } }, calls: true })
    const closed = { [`error:${refused.code}@ABC`]: JSON.stringify(refused) }
    expect(rowOf(base({}, { trackers, noticesDismissed: closed }), 'ABC').lamp).not.toBe('error')
  })

  it('says a pause without a task', () => {
    const row = rowOf(base({ active: [lane('ABC', null, { paused: true })] }), 'ABC')
    expect(row).toMatchObject({ lamp: 'stopped', line: { kind: 'paused', error: null }, calls: false })
  })

  it('says until when a spent limit holds the task', () => {
    const resetsAt = '2026-12-26T18:34:00.000Z'
    const held = lane('ABC', 'ABC-5')
    held.current!.limit = { at: daysAgo(0), account: null, resetsAt, lastReplyAt: null, then: 'resume', acted: null }
    expect(rowOf(base({ active: [held] }), 'ABC')).toMatchObject({ lamp: 'limit', line: { note: { kind: 'limit', until: resetsAt } }, calls: false })
  })

  it('says what a chain between tasks waits for, else that it starts', () => {
    expect(rowOf(base({ active: [lane('ABC', null)] }), 'ABC')).toMatchObject({ lamp: 'working', line: { kind: 'starting' } })
    const waits = rowOf(base({ active: [lane('ABC', null, { limitUntil: '2026-12-26T18:34:00.000Z' })] }), 'ABC')
    expect(waits.line).toMatchObject({ kind: 'wait', wait: { kind: 'limit' } })
    expect(waits.calls).toBe(false)
  })

  it('calls on a wait only the person can end', () => {
    const notice = textNotice('busy')
    const row = rowOf(base({ active: [lane('ABC', null, { slotWait: { notice } as ActiveChainView['slotWait'] & object })] }), 'ABC')
    expect(row).toMatchObject({ line: { kind: 'wait', wait: { kind: 'slot' } }, calls: true })
  })

  it('gives a queued project its place', () => {
    expect(rowOf(base({ queue: ['OPS', 'ABC'] }), 'ABC')).toMatchObject({ lamp: 'queued', line: { kind: 'queued', place: 2 }, busy: true })
  })

  it('says a project waits for new tasks instead of giving it a place', () => {
    const state = base({ queue: ['ABC'] })
    const waiting = { ...state, chain: { ...state.chain, awaiting: ['ABC'] } }
    expect(rowOf(waiting, 'ABC')).toMatchObject({ lamp: 'awaiting', line: { kind: 'awaiting' }, calls: false })
  })

  it('counts the ready tasks without the skipped and the held ones', () => {
    const state = base({ skipped: { OPS: ['OPS-2'] } })
    expect(rowOf(state, 'OPS')).toMatchObject({ lamp: 'ready', line: { kind: 'ready', count: 1 }, busy: false })
  })

  it('says why the tasks have no order', () => {
    const state = base()
    const order = { ...state.chain.projects.ABC!, error: textNotice('A cycle of blockers') }
    const row = rowOf({ ...state, chain: { ...state.chain, projects: { ...state.chain.projects, ABC: order } } }, 'ABC')
    expect(row).toMatchObject({ lamp: 'error', line: { kind: 'error', why: 'A cycle of blockers' }, calls: true })
  })

  it('says when a project without tasks last had a chat', () => {
    const chatAt = daysAgo(1)
    expect(rowOf(base({}, { pulse: { XYZ: pulse({ chatAt }) } }), 'XYZ')).toMatchObject({ lamp: 'none', line: { kind: 'chat', at: chatAt } })
    expect(rowOf(base(), 'XYZ').line).toEqual({ kind: 'none' })
  })

  it('tells tasks not read yet from none', () => {
    const state = base()
    const { XYZ: _gone, ...projects } = state.chain.projects
    expect(rowOf({ ...state, chain: { ...state.chain, projects } }, 'XYZ').line).toEqual({ kind: 'reading' })
  })

  it('promises no tasks from a list read before the tracker came back', () => {
    const view = FAKE.trackers.find((each) => each.projects.includes('OPS'))!
    const back = { ...view, liveSince: daysAgo(0), readAt: { OPS: daysAgo(1) } }
    expect(rowOf(base({}, { trackers: [back] }), 'OPS').line).toEqual({ kind: 'reading' })
    expect(rowOf(base({}, { trackers: [{ ...back, readAt: { OPS: daysAgo(0) } }] }), 'OPS').line.kind).toBe('ready')
  })

  it('counts the chats that wait, else the unread ones', () => {
    const state = base({}, { pulse: { ABC: pulse({ waiting: 2, unread: 5 }), OPS: pulse({ unread: 3 }) } })
    expect(rowOf(state, 'ABC')).toMatchObject({ chats: { count: 2, tone: 'waiting' }, calls: true })
    expect(rowOf(state, 'OPS')).toMatchObject({ chats: { count: 3, tone: 'unread' }, calls: false })
    expect(rowOf(state, 'XYZ').chats).toBeNull()
  })

  it('takes a project for quiet after 14 days without a move, ready tasks or not', () => {
    const quiet = (state: EvenKeelState) => railView(state, NOW).quiet
    expect(quiet(base({}, { pulse: { OPS: pulse({ movedAt: daysAgo(15) }), XYZ: pulse({ movedAt: daysAgo(13) }) } }))).toEqual(['OPS'])
    expect(quiet(base())).toEqual([])
    expect(quiet(base({ queue: ['OPS'] }, { pulse: { OPS: pulse({ movedAt: daysAgo(15) }) } }))).toEqual([])
    expect(quiet(base({}, { pulse: { OPS: pulse({ movedAt: daysAgo(15), unread: 1 }) } }))).toEqual([])
  })

  it('marks a test project, the demo not among them', () => {
    const state = base()
    const tested = { ...state, config: { ...state.config, projects: { ...state.config.projects, OPS: { ...state.config.projects.OPS!, testProject: true } } } }
    expect(rowOf(tested, 'OPS').test).toBe(true)
    expect(rowOf({ ...tested, demo: { project: 'OPS' } as EvenKeelState['demo'] }, 'OPS').test).toBe(false)
  })

  it('stands an older service that sends no pulse', () => {
    const { pulse: _none, ...older } = base()
    expect(railView(older, NOW).rows).toHaveLength(4)
  })
})

describe('railGroups', () => {
  const row = (project: string, part: Partial<RailRow> = {}) => ({ project, test: false, calls: false, ...part }) as RailRow
  const rows = [row('A'), row('B'), row('T', { test: true }), row('C')]
  const ids = (each: (RailRow | RailFolderItem)[]) => each.map((item) => (isFolder(item) ? `[${item.rows.map(({ project }) => project).join(' ')}]` : item.project))

  it('puts the quiet and the test projects under their folds', () => {
    const groups = railGroups(rows, ['B'], [])
    expect([ids(groups.main), ids(groups.quiet), ids(groups.test)]).toEqual([['A', 'C'], ['B'], ['T']])
  })

  it('keeps a lifted project in its place of the list', () => {
    const groups = railGroups(rows, ['B'], ['B', 'T'])
    expect([ids(groups.main), ids(groups.quiet), ids(groups.test)]).toEqual([['A', 'B', 'T', 'C'], [], []])
  })

  it('keeps a folder in the list with its quiet and test projects, which stand in no fold', () => {
    const groups = railGroups(rows, ['B'], [], [{ id: 'f', name: null, projects: ['B', 'T'] }])
    expect([ids(groups.main), ids(groups.quiet), ids(groups.test)]).toEqual([['A', '[B T]', 'C'], [], []])
  })
})

describe('folderSummary', () => {
  const row = (project: string, part: Partial<RailRow> = {}) => ({ project, lamp: 'none', chats: null, calls: false, line: { kind: 'none' }, ...part }) as RailRow

  it('shows the worst of its lamps: an error, else work, else ready', () => {
    const lamp = (...lamps: RailRow['lamp'][]) => folderSummary(lamps.map((each, at) => row(`P${at}`, { lamp: each })), []).lamp
    expect(lamp('none', 'ready', 'working', 'error')).toBe('error')
    expect(lamp('ready', 'working', 'queued')).toBe('working')
    expect(lamp('none', 'ready')).toBe('ready')
    expect(lamp('none', 'queued')).toBe('none')
  })

  it('sums the chats that wait, else the unread ones', () => {
    const chats = (...each: RailRow['chats'][]) => folderSummary(each.map((own, at) => row(`P${at}`, { chats: own })), []).chats
    expect(chats({ count: 1, tone: 'waiting' }, { count: 5, tone: 'unread' }, { count: 2, tone: 'waiting' })).toEqual({ count: 3, tone: 'waiting' })
    expect(chats({ count: 3, tone: 'unread' }, null, { count: 1, tone: 'unread' })).toEqual({ count: 4, tone: 'unread' })
    expect(chats(null, null)).toBeNull()
  })

  it('counts the projects at work, names the question and calls', () => {
    const task = (id: string, lamp: RailRow['lamp'], question: boolean): Partial<RailRow> => ({ lamp, calls: question, line: { kind: 'task', task: id, title: null, rest: [], note: question ? { kind: 'question' } : null } })
    const summary = folderSummary([row('A', task('A-1', 'working', false)), row('B', task('B-7', 'waiting', true)), row('C')], [])
    expect(summary).toMatchObject({ busy: 2, ask: { project: 'B', task: 'B-7' }, calls: true, still: false })
  })

  it('is grey only with all its projects quiet', () => {
    expect(folderSummary([row('A'), row('B')], ['A', 'B']).still).toBe(true)
    expect(folderSummary([row('A'), row('B')], ['A']).still).toBe(false)
  })
})
