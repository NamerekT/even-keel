import { describe, expect, it } from 'vitest'
import type { ChatCard } from '../../../src/chats/model.js'
import type { EvenKeelState, SessionView } from '../../../src/state.js'
import { activeIds, changedIds, idleGroups, launchedIds, type IdleInput } from './idle.js'
import type { Hit, Kind } from './match.js'

const hit = (id: string, kind: Kind, project: string | null = 'p-abc'): Hit => ({ id, kind, project, title: id, href: `/${id}`, open: { kind: 'go' } })

const tasks = Array.from({ length: 7 }, (_, index) => hit(`task:p-abc:ABC-${index + 1}`, 'task'))
const chats = [hit('chat:p-abc:c1', 'chat'), hit('chat:p-abc:c2', 'chat')]
const projects = [hit('project:p-abc', 'project'), hit('project:p-xyz', 'project', 'p-xyz')]

const input = (change: Partial<IdleInput> = {}): IdleInput => ({
  hits: [...tasks, ...chats, ...projects],
  recent: [],
  active: [],
  changed: [],
  launched: [],
  shown: () => true,
  wide: true,
  projects: true,
  ...change,
})
const ids = (groups: ReturnType<typeof idleGroups>) => groups.map((group) => [group.kind, group.hits.map((each) => each.id)])

describe('the groups of the empty field (BTN-2103)', () => {
  it('stands active chats, recent picks, changed tasks and run projects in this order', () => {
    const groups = idleGroups(
      input({ active: ['chat:p-abc:c1'], recent: ['task:p-abc:ABC-1'], changed: ['task:p-abc:ABC-2'], launched: ['project:p-xyz'] }),
    )
    expect(ids(groups)).toEqual([
      ['active', ['chat:p-abc:c1']],
      ['recent', ['task:p-abc:ABC-1']],
      ['changed', ['task:p-abc:ABC-2']],
      ['launched', ['project:p-xyz']],
    ])
  })

  it('shows a thing once, in the topmost group it fits', () => {
    const groups = idleGroups(
      input({
        active: ['chat:p-abc:c1'],
        recent: ['chat:p-abc:c1', 'task:p-abc:ABC-1', 'project:p-abc'],
        changed: ['task:p-abc:ABC-1', 'task:p-abc:ABC-2'],
        launched: ['project:p-abc', 'project:p-xyz'],
      }),
    )
    expect(ids(groups)).toEqual([
      ['active', ['chat:p-abc:c1']],
      ['recent', ['task:p-abc:ABC-1', 'project:p-abc']],
      ['changed', ['task:p-abc:ABC-2']],
      ['launched', ['project:p-xyz']],
    ])
  })

  it('keeps 4 rows a group under "All" and more on a kind\'s tab', () => {
    const all = tasks.map((each) => each.id)
    expect(idleGroups(input({ recent: all, changed: [...all].reverse() })).map((group) => group.hits.length)).toEqual([4, 3])
    expect(idleGroups(input({ recent: all, wide: false })).map((group) => group.hits.length)).toEqual([7])
  })

  it('takes a group past the things a later group of the same kind would show only after the dedup', () => {
    const all = tasks.map((each) => each.id)
    // Recent shows ABC-1…4; the changed list starts with them and goes on with ABC-5…7.
    expect(ids(idleGroups(input({ recent: all.slice(0, 4), changed: all })))[1]).toEqual(['changed', ['task:p-abc:ABC-5', 'task:p-abc:ABC-6', 'task:p-abc:ABC-7']])
  })

  it('leaves out an empty group, the projects under a chip, and what the scope or the tab hides', () => {
    expect(idleGroups(input())).toEqual([])
    expect(ids(idleGroups(input({ launched: ['project:p-abc'], projects: false })))).toEqual([])
    const onlyTasks = idleGroups(input({ active: ['chat:p-abc:c1'], recent: ['chat:p-abc:c2', 'task:p-abc:ABC-1'], shown: (each) => each.kind === 'task' }))
    expect(ids(onlyTasks)).toEqual([['recent', ['task:p-abc:ABC-1']]])
  })

  it('passes over an id no hit has: a thing gone since', () => {
    expect(ids(idleGroups(input({ recent: ['task:p-abc:ABC-99', 'task:p-abc:ABC-1'] })))).toEqual([['recent', ['task:p-abc:ABC-1']]])
  })
})

const view = (sessionId: string, task: string, change: Partial<SessionView> = {}): SessionView =>
  ({ sessionId, task, lamp: 'working', startedAt: '2026-01-01T10:00:00Z', lastActivityAt: '2026-01-01T10:00:00Z', checkpoint: false, apiErrorKind: null, ...change }) as SessionView

const card = (id: string, state: ChatCard['state'], raisedAt: string): ChatCard => ({ id, project: 'p-abc', title: id, state, raisedAt, lastAt: '2026-01-01T12:00:00Z' }) as ChatCard

const base = {
  projects: ['p-abc', 'p-xyz'],
  projectKeys: { 'p-abc': 'ABC', 'p-xyz': 'XYZ' },
  taskPrefixes: { 'p-abc': 'ABC', 'p-xyz': 'XYZ' },
  tasks: [] as unknown[],
  sessions: [] as SessionView[],
  taskSessions: {},
  ranAt: {},
} as unknown as EvenKeelState

describe('what the groups are made of (BTN-2103)', () => {
  it('takes the chats and the sessions that work or wait for an answer, those waiting first, the latest first', () => {
    const state = {
      ...base,
      tasks: [{ id: 'ABC-1', project: 'p-abc', status: { name: 'In Progress', category: 'Active' } }],
      sessions: [
        view('s1', 'ABC-1', { raisedAt: '2026-01-01T10:05:00Z', lastActivityAt: '2026-01-01T10:30:00Z' }),
        view('s2', 'ABC-1', { lamp: 'finished' }),
        view('s3', 'ABC-1', { lamp: 'waiting', waitingFor: 'answer', lastActivityAt: '2026-01-01T09:00:00Z' }),
        view('s4', 'ABC-1', { lamp: 'error', ended: true }),
      ],
    } as unknown as EvenKeelState
    const pageChats = new Map([['p-abc', [card('c1', 'working', '2026-01-01T10:10:00Z'), card('c2', 'cold', '2026-01-01T11:00:00Z'), card('c3', 'waiting', '2026-01-01T08:00:00Z')]]])
    expect(activeIds(state, pageChats)).toEqual(['session:s3', 'chat:p-abc:c3', 'chat:p-abc:c1', 'session:s1'])
  })

  it('orders the tasks by their last change, newest first, leaving out those their tracker does not date', () => {
    const state = {
      ...base,
      tasks: [
        { id: 'ABC-1', project: 'p-abc', updatedAt: '2026-01-01T10:00:00.000Z' },
        { id: 'ABC-2', project: 'p-abc' },
        { id: 'XYZ-1', project: 'p-xyz', updatedAt: '2026-01-02T10:00:00.000Z' },
      ],
    } as unknown as EvenKeelState
    expect(changedIds(state)).toEqual(['task:p-xyz:XYZ-1', 'task:p-abc:ABC-1'])
  })

  it('orders the projects by their last run: the launch journal, the older runs and the live sessions', () => {
    const state = {
      ...base,
      projects: ['p-abc', 'p-xyz', 'p-new'],
      taskSessions: { 'ABC-1': [{ sessionId: 'a', at: '2026-01-01T10:00:00Z' }], 'chat-1': [{ sessionId: 'c', at: '2026-01-09T10:00:00Z' }] },
      ranAt: { 'XYZ-4': '2026-01-03T10:00:00Z' },
      sessions: [view('s1', 'ABC-2', { startedAt: '2026-01-02T10:00:00Z' })],
    } as unknown as EvenKeelState
    expect(launchedIds(state)).toEqual(['project:p-xyz', 'project:p-abc'])
  })
})
