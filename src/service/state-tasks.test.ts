import { describe, expect, it } from 'vitest'
import { applyPatch } from '../../web/src/live/patch.js'
import { EventHub } from '../events.js'
import type { Patch } from '../patch.js'
import type { ProjectTask } from '../state.js'
import type { Task } from '../tracker/model.js'
import { STATE_PARTS, stateTasks } from './state-tasks.js'

const task = (id: string, status = 'Todo'): Task => ({
  id,
  title: id,
  status: { name: status, category: status === 'Done' ? 'Won' : 'ToDo' },
  blockedBy: [],
  parent: null,
  subtasks: 0,
  milestone: null,
  priority: 'none',
  labels: [],
  estimate: null,
  question: false,
})

const names = (tasks: ProjectTask[]) => tasks.map((each) => `${each.project}:${each.id}`)

/** A page on the state stream: the state as its patches leave it, and the frames it got. */
function page(first: Record<string, Task[]>) {
  const hub = new EventHub(STATE_PARTS)
  const frames: { event: string; data: unknown }[] = []
  let state: { tasks: ProjectTask[] } | null = null
  const stateOf = (tasks: Record<string, Task[]>) => ({ tasks: stateTasks(Object.keys(tasks), new Map(Object.entries(tasks))) })
  hub.join('state', stateOf(first), (frame) => {
    const [, event, json] = /^event: (.*)\ndata: (.*)\n\n$/.exec(frame)!
    const data = JSON.parse(json!) as unknown
    frames.push({ event: event!, data })
    state = event === 'state' ? (data as { tasks: ProjectTask[] }) : applyPatch(state!, data as Patch)
  })
  return {
    frames,
    tasks: () => state!.tasks,
    change: (tasks: Record<string, Task[]>) => hub.broadcast('state', stateOf(tasks)),
  }
}

describe('the tasks of the state stream (BTN-2111)', () => {
  it('sends the one task that changed, and leaves the others the same objects', () => {
    const { frames, tasks, change } = page({ p1: [task('A-1'), task('A-2')], p2: [task('B-1')] })
    const before = tasks()
    change({ p1: [task('A-1'), task('A-2', 'Done')], p2: [task('B-1')] })
    expect(frames).toHaveLength(2)
    expect(frames[1]).toEqual({ event: 'statePatch', data: { keyed: { tasks: { by: 'uid', changed: [{ ...task('A-2', 'Done'), project: 'p1', uid: 'p1/A-2' }] } } } })
    expect(tasks()[1]!.status.name).toBe('Done')
    expect(tasks()[0]).toBe(before[0])
    expect(tasks()[2]).toBe(before[2])
  })

  it('keeps apart one task number in two projects reading one tracker project', () => {
    const { tasks, change } = page({ p1: [task('A-1')], p2: [task('A-1')] })
    const before = tasks()
    change({ p1: [task('A-1')], p2: [task('A-1', 'Done')] })
    expect(tasks().map((each) => [each.project, each.status.name])).toEqual([['p1', 'Todo'], ['p2', 'Done']])
    expect(tasks()[0]).toBe(before[0])
  })

  it('follows a task added and one gone, sending their order and only the new task', () => {
    const { frames, tasks, change } = page({ p1: [task('A-1'), task('A-3')], p2: [task('B-1')] })
    change({ p1: [task('A-2'), task('A-3')], p2: [task('B-1')] })
    expect(names(tasks())).toEqual(['p1:A-2', 'p1:A-3', 'p2:B-1'])
    expect(frames[1]!.data).toMatchObject({ keyed: { tasks: { order: ['p1/A-2', 'p1/A-3', 'p2/B-1'], changed: [{ id: 'A-2' }] } } })
  })

  it('sends no order when the tracker only lists the same tasks anew: an edited one first, a closed one last', () => {
    const { frames, change } = page({ p1: [task('A-2'), task('A-10'), task('FED-1'), task('A-1')] })
    change({ p1: [task('A-10', 'Done'), task('A-1'), task('A-2'), task('FED-1')] })
    expect(frames[1]!.data).toEqual({ keyed: { tasks: { by: 'uid', changed: [expect.objectContaining({ id: 'A-10' })] } } })
  })

  it('lists a project\'s tasks by key and number, the projects in their own order', () => {
    const tasks = stateTasks(['p2', 'p1'], new Map([['p1', [task('A-10'), task('A-9'), task('odd')]], ['p2', [task('FED-1'), task('A-2')]]]))
    expect(names(tasks)).toEqual(['p2:A-2', 'p2:FED-1', 'p1:A-9', 'p1:A-10', 'p1:odd'])
  })
})
