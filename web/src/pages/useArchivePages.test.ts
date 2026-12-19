// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ArchivePage, EvenKeelState } from '../../../src/state.js'
import { fakeTask } from '../../../src/tracker/fixture.js'
import type { Task } from '../../../src/tracker/model.js'
import type { LiveSource } from '../live/connection.js'
import { LiveProvider } from '../live/context.js'
import { useArchivePages, type ArchivePages } from './useArchivePages.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let root: Root
let pages: ArchivePages
let calls: { name: string; body: Record<string, unknown>; give: (answer: unknown) => void }[]

const done = { name: 'Done', category: 'Won' as const }
const closed = (id: string, fields: Partial<Task> = {}): Task => fakeTask(id, { status: done, ...fields })
const snapshot = { state: null }
const source = {
  subscribe: () => () => {},
  snapshot: () => snapshot,
  query: (name: string, body: Record<string, unknown>) => new Promise((give) => calls.push({ name, body, give })),
} as unknown as LiveSource

function stateOf(tasks: Record<string, Task[]>, more: number, parents: Task[] = [], read = true): EvenKeelState {
  return {
    tasks: Object.entries(tasks).flatMap(([project, list]) => list.map((task) => ({ ...task, project }))),
    parents: { p1: parents },
    archiveMore: { p1: more, p2: more },
    taskSessions: {},
    chain: { projects: read ? { p1: {}, p2: {} } : {} },
  } as unknown as EvenKeelState
}

function Probe({ state, project }: { state: EvenKeelState; project: string }) {
  pages = useArchivePages(state, project)
  return null
}

const show = (state: EvenKeelState, project = 'p1') => act(async () => root.render(createElement(LiveProvider, { source, children: createElement(Probe, { state, project }) })))
const answer = (index: number, page: ArchivePage | Task[]) => act(async () => calls[index]!.give(page))
const ids = () => pages.older.rows.map((row) => row.id)

beforeEach(async () => {
  calls = []
  root = createRoot(document.createElement('div'))
  await show(stateOf({ p1: [closed('T-8'), closed('T-9'), fakeTask('T-10')] }, 30))
})

afterEach(() => act(async () => root.unmount()))

async function open(): Promise<void> {
  await act(async () => void pages.press(11, 'open'))
  await answer(0, { tasks: [closed('T-7'), closed('T-6')], next: null })
}

describe('useArchivePages', () => {
  it('asks nothing until a press', () => {
    expect(calls).toEqual([])
    expect(pages.older).toMatchObject({ rows: [], left: 30, spare: 0 })
  })

  it('gives the rows oldest first', async () => {
    await act(async () => void pages.press(11, 'open'))
    expect(pages.busy).toBe('open')
    await answer(0, { tasks: [closed('T-7'), closed('T-6')], next: null })
    expect([ids(), pages.busy]).toEqual([['T-6', 'T-7'], null])
    expect(calls.map(({ name, body }) => ({ name, ...body }))).toEqual([{ name: 'archive/page', project: 'p1', after: null }])
  })

  it('keeps the rows over a new state, an empty one after a restart too', async () => {
    await open()
    await show(stateOf({ p1: [] }, 0, [], false))
    expect(ids()).toEqual(['T-6', 'T-7'])
    await show(stateOf({ p1: [closed('T-8'), closed('T-9'), fakeTask('T-10')] }, 30))
    expect(ids()).toEqual(['T-6', 'T-7'])
    expect(calls).toHaveLength(1)
  })

  it('takes in a closed task that left the state, at once and once', async () => {
    await open()
    await show(stateOf({ p1: [closed('T-9'), fakeTask('T-10')] }, 31))
    expect(ids()).toEqual(['T-6', 'T-7', 'T-8'])
    expect(calls[1]).toMatchObject({ name: 'archive/has', body: { project: 'p1', tasks: ['T-8'] } })
    await answer(1, [closed('T-8')])
    expect(ids()).toEqual(['T-6', 'T-7', 'T-8'])
  })

  it('takes in the last open task of a milestone once it is closed, in its closed look, and the count agrees (BTN-2189)', async () => {
    await open()
    await show(stateOf({ p1: [] }, 5))
    expect(ids()).toEqual(['T-6', 'T-7', 'T-8', 'T-9'])
    expect(calls[1]).toMatchObject({ name: 'archive/has', body: { project: 'p1', tasks: ['T-8', 'T-9', 'T-10'] } })
    await answer(1, [closed('T-8'), closed('T-9'), closed('T-10')])
    expect(ids()).toEqual(['T-6', 'T-7', 'T-8', 'T-9', 'T-10'])
    expect(pages.older.rows.at(-1)).toMatchObject({ status: 'Done', stage: 'Won' })
    expect(pages.older.left).toBe(0)
  })

  it('never takes in an open task that left canceled (BTN-2189)', async () => {
    await open()
    await show(stateOf({ p1: [] }, 4))
    expect(ids()).not.toContain('T-10')
    await answer(1, [closed('T-8'), closed('T-9')])
    expect(ids()).toEqual(['T-6', 'T-7', 'T-8', 'T-9'])
    expect(pages.older.left).toBe(0)
  })

  it('notices a task that left while the state had no tasks yet', async () => {
    await open()
    await show(stateOf({ p1: [] }, 0, [], false))
    await show(stateOf({ p1: [closed('T-9')] }, 31))
    expect(ids()).toEqual(['T-6', 'T-7', 'T-8'])
  })

  it('asks nothing of a canceled task, one that became a parent or an open parent', async () => {
    const canceled = fakeTask('T-5', { status: { name: 'Canceled', category: 'Lost' } })
    await show(stateOf({ p1: [canceled, closed('T-8'), closed('T-9'), fakeTask('T-10', { subtasks: 2 })] }, 30))
    await open()
    await show(stateOf({ p1: [closed('T-9')] }, 31, [closed('T-8', { subtasks: 1 })]))
    expect(ids()).toEqual(['T-6', 'T-7'])
    expect(calls).toHaveLength(1)
  })

  it('drops a loaded task while the state holds it, reopened or as a parent', async () => {
    await open()
    await show(stateOf({ p1: [fakeTask('T-7'), closed('T-8'), closed('T-9'), fakeTask('T-10')] }, 29, [closed('T-6', { subtasks: 2 })]))
    expect(ids()).toEqual([])
  })

  it('starts anew for another project and drops what comes for the one left', async () => {
    await act(async () => void pages.press(11, 'open'))
    await show(stateOf({ p1: [], p2: [] }, 30), 'p2')
    expect([ids(), pages.busy]).toEqual([[], null])
    await answer(0, { tasks: [closed('T-7')], next: 'a' })
    expect(ids()).toEqual([])
    expect(calls).toHaveLength(1)
  })

  it('seeks a task neither the state nor the rows have, and only where the trackers hold more', async () => {
    await act(async () => pages.seek('T-9'))
    expect(calls).toHaveLength(0)
    await act(async () => pages.seek('T-3'))
    expect(calls[0]!.body).toEqual({ project: 'p1', after: null, focus: 'T-3' })
    await show(stateOf({ p1: [], p2: [] }, 0), 'p2')
    await act(async () => pages.seek('T-3'))
    expect(calls).toHaveLength(1)
  })
})
