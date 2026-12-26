import { describe, expect, it } from 'vitest'
import { taskRun, type TaskRun } from '../sessions/runs.js'
import type { Task } from '../tracker/model.js'
import { taskPlace } from './task-place.js'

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
