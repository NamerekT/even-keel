import { describe, expect, it } from 'vitest'
import type { Task, TaskPriority } from '../../../src/tracker/model.js'
import { BACKLOG_ORDERS, orderMoves, parseBacklogOrder, sortBacklog } from './backlogOrder.js'

const task = (id: string, priority: TaskPriority = 'none') => ({ id, priority }) as Task
const ids = (tasks: Task[]) => tasks.map((one) => one.id)

describe('sortBacklog', () => {
  const tasks = [task('BTN-9', 'low'), task('BTN-85', 'high'), task('BTN-10', 'urgent'), task('BTN-146', 'low'), task('BTN-2', 'none')]

  it('puts the newest task on top by its number, not by its text', () => {
    expect(ids(sortBacklog(tasks, 'new'))).toEqual(['BTN-146', 'BTN-85', 'BTN-10', 'BTN-9', 'BTN-2'])
  })

  it('puts the oldest on top', () => {
    expect(ids(sortBacklog(tasks, 'old'))).toEqual(['BTN-2', 'BTN-9', 'BTN-10', 'BTN-85', 'BTN-146'])
  })

  it('orders by priority, the newest first inside one priority', () => {
    expect(ids(sortBacklog(tasks, 'priority'))).toEqual(['BTN-10', 'BTN-85', 'BTN-146', 'BTN-9', 'BTN-2'])
  })

  it('leaves the list it was given as it was', () => {
    sortBacklog(tasks, 'new')
    expect(ids(tasks)).toEqual(['BTN-9', 'BTN-85', 'BTN-10', 'BTN-146', 'BTN-2'])
  })
})

describe('orderMoves', () => {
  const view = { top: 100, bottom: 500 }
  const before = [{ id: 'A', top: 120 }, { id: 'B', top: 180 }, { id: 'C', top: 900 }]

  it('glides a row that was on screen and stays on it, and leaves alone one that did not move', () => {
    const moves = orderMoves(before, [{ id: 'B', top: 120 }, { id: 'A', top: 180 }, { id: 'C', top: 900 }], view)
    expect(moves.map(({ id, from, fade }) => [id, from, fade])).toEqual([['B', 60, false], ['A', -60, false]])
  })

  it('fades in, a short way from its place, a row that comes from beyond the edge or was not drawn: the list is never empty', () => {
    const moves = orderMoves(before, [{ id: 'C', top: 120 }, { id: 'D', top: 180 }, { id: 'A', top: 240 }], view)
    expect(moves.map(({ id, from, fade }) => [id, from, fade])).toEqual([['C', 16, true], ['D', 16, true], ['A', -120, false]])
  })

  it('moves nothing beyond the edge', () => {
    expect(orderMoves(before, [{ id: 'C', top: 120 }, { id: 'B', top: 900 }, { id: 'A', top: 960 }], view).map(({ id }) => id)).toEqual(['C'])
  })
})

describe('parseBacklogOrder', () => {
  it('takes a stored order and falls back to the newest first', () => {
    for (const order of BACKLOG_ORDERS) expect(parseBacklogOrder(order)).toBe(order)
    expect(parseBacklogOrder(null)).toBe('new')
    expect(parseBacklogOrder('milestone')).toBe('new')
  })
})
