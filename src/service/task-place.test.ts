import { describe, expect, it } from 'vitest'
import { taskRun, type TaskRun } from '../sessions/runs.js'
import type { Task } from '../tracker/model.js'
import { notice } from '../notice/notice.js'
import type { LaunchEntry } from '../chain/model.js'
import type { EventDraft } from '../event-log/model.js'
import { placing, taskPlace } from './task-place.js'

const task = (id: string, component: string, componentMachines?: string[]) => ({ id, component, ...(componentMachines !== undefined && { componentMachines }) }) as Task

function context(tasks: Task[], runs: Record<string, TaskRun> = {}) {
  const tasksByProject = new Map([['p1', tasks]])
  return { tasksByProject, runOfTask: (_: string, id: string) => runs[id] } as unknown as Parameters<typeof taskPlace>[0] & { tasksByProject: Map<string, Task[]> }
}

describe('where a task of the project may run (BTN-2512)', () => {
  it("is its component's, and its own choice goes over it, \"any\" too", () => {
    const ctx = context([task('ABC-1', 'App', ['os:windows']), task('ABC-2', 'App', ['os:windows'])], { 'ABC-2': taskRun({ machines: [] }) })
    expect(taskPlace(ctx, 'p1', 'ABC-1')).toEqual({ choice: ['os:windows'], from: 'App', own: false })
    expect(taskPlace(ctx, 'p1', 'ABC-2')).toEqual({ choice: [], from: null, own: true })
  })

  it('follows the next read of the tasks: a task moved to another component, a component with other machines', () => {
    const ctx = context([task('ABC-1', 'App', ['os:windows'])])
    expect(taskPlace(ctx, 'p1', 'ABC-1').choice).toEqual(['os:windows'])
    ctx.tasksByProject.set('p1', [task('ABC-1', 'Server', ['os:linux'])])
    expect(taskPlace(ctx, 'p1', 'ABC-1')).toMatchObject({ choice: ['os:linux'], from: 'Server' })
    ctx.tasksByProject.set('p1', [task('ABC-1', 'Server')])
    expect(taskPlace(ctx, 'p1', 'ABC-1').choice).toEqual([])
  })

  it('is anywhere for a task or a project it does not know', () => {
    const ctx = context([])
    expect(taskPlace(ctx, 'p1', 'ABC-9').choice).toEqual([])
    expect(taskPlace(ctx, 'p2', 'ABC-9').choice).toEqual([])
  })
})

describe('what a CHANGE MACHINE line is followed by (BTN-2513)', () => {
  function hub(run?: TaskRun) {
    const runs: Record<string, TaskRun | null | undefined> = { 'ABC-1': run }
    const launches: LaunchEntry[] = []
    const events: EventDraft[] = []
    const deps = placing({
      configStore: { current: { profiles: [] } },
      eventLog: { add: (draft: EventDraft) => void events.push(draft) },
      launches,
      machineLink: {
        own: () => 'm1',
        network: {
          names: () => ({ m1: 'home-server', m2: 'Office-PC' }),
          kinds: () => ({ m1: { platform: 'linux' }, m2: { platform: 'win32' } }),
          listedOf: () => ['m1', 'm2'],
          poolOf: () => ['m1', 'm2'],
          live: () => ['m1', 'm2'],
        },
      },
      runOfTask: (_project: string, task: string) => runs[task] ?? undefined,
      setTaskRun: (_project: string, task: string, next: TaskRun | null) => void (runs[task] = next),
    } as unknown as Parameters<typeof placing>[0])
    return { deps, runs, launches, events }
  }

  it('takes a machine by its name in any case, a system, and nothing else', () => {
    const { deps } = hub()
    expect(['office-pc', 'm2', 'Windows', 'mac', 'Solaris', ''].map((name) => deps.entryOf('p1', name))).toEqual(['m2', 'm2', 'os:windows', 'os:macos', undefined, undefined])
  })

  it("writes the machines into the task's run and leaves the rest of it", () => {
    const { deps, runs } = hub(taskRun({ provider: 'claude', model: 'opus' }))
    expect(deps.choice('p1', 'ABC-1')).toBeUndefined()
    deps.choose('p1', 'ABC-1', ['os:windows'])
    expect(runs['ABC-1']).toMatchObject({ provider: 'claude', model: 'opus', machines: ['os:windows'] })
    expect(deps.choice('p1', 'ABC-1')).toEqual(['os:windows'])
  })

  it('remembers a move by the launch log, of that task alone', () => {
    const { deps, launches } = hub()
    launches.push({ at: '2026-12-26T09:00:00.000Z', project: 'p1', task: 'ABC-1', sessionId: 's1', reason: 'changeMachine' }, { at: '2026-12-26T09:00:00.000Z', project: 'p1', task: 'ABC-2', sessionId: 's2' })
    expect([deps.moved('p1', 'ABC-1'), deps.moved('p1', 'ABC-2'), deps.moved('p2', 'ABC-1')]).toEqual([true, false, false])
  })

  it("tells the task's log in names, not ids", () => {
    const { deps, events } = hub()
    deps.told('p1', 'ABC-1', 'm1', ['os:windows', 'm2'], 'the installer')
    expect(events).toEqual([{ level: 'info', notice: notice('eventLog.machineChanged', { task: 'ABC-1', from: 'home-server', to: 'Windows, Office-PC', why: 'the installer' }), place: { view: 'task', project: 'p1', task: 'ABC-1' } }])
  })
})
