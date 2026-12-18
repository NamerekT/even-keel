import { describe, expect, it } from 'vitest'
import type { Task } from '../tracker/model.js'
import { done, setup, task } from './dispatcher.fixture.js'

const inMilestone = (id: string, label: string, ...rest: Task[]): Task => ({ ...task(id), milestone: { label, targetDate: null }, ...rest[0] })

function chain() {
  const context = setup()
  context.dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2'), task('ABC-3')])
  return context
}

describe('Dispatcher with a stop block in the chain (BTN-980)', () => {
  it('takes nothing below a plain stop: once the chain comes to it, it stops and the stop is gone', async () => {
    const { dispatcher, launched, events } = chain()
    dispatcher.addStop('ABC', { before: 'ABC-2', milestone: null })
    await dispatcher.start('ABC')
    await dispatcher.idle()
    expect(launched).toEqual(['ABC/ABC-1'])

    dispatcher.setTasks('ABC', [task('ABC-1', done), task('ABC-2'), task('ABC-3')])
    await dispatcher.idle()

    expect(launched).toEqual(['ABC/ABC-1'])
    expect(dispatcher.state.active).toEqual([])
    expect(dispatcher.state.stops.ABC).toBeUndefined()
    expect(events.map((event) => event.notice.code)).toEqual(['eventLog.chainAtStop'])
  })

  it('goes on past the stop with the next Start', async () => {
    const { dispatcher, launched } = chain()
    dispatcher.addStop('ABC', { before: 'ABC-2', milestone: null })
    await dispatcher.start('ABC')
    await dispatcher.idle()
    dispatcher.setTasks('ABC', [task('ABC-1', done), task('ABC-2'), task('ABC-3')])
    await dispatcher.idle()

    await dispatcher.start('ABC')
    await dispatcher.idle()
    expect(launched).toEqual(['ABC/ABC-1', 'ABC/ABC-2'])
  })

  it('Start passes a stop the chain stands at the top of instead of refusing for want of tasks', async () => {
    const { dispatcher, launched } = chain()
    dispatcher.addStop('ABC', { before: 'ABC-1', milestone: null })
    await dispatcher.start('ABC')
    await dispatcher.idle()

    expect(launched).toEqual(['ABC/ABC-1'])
    expect(dispatcher.state.stops.ABC).toBeUndefined()
  })

  it('stays at a timed stop with the time it was reached and starts the chain again at its time', async () => {
    const { dispatcher, launched, clock } = chain()
    dispatcher.addStop('ABC', { before: 'ABC-2', milestone: null, until: '2026-09-27T09:00:00.000Z' })
    await dispatcher.start('ABC')
    await dispatcher.idle()
    dispatcher.setTasks('ABC', [task('ABC-1', done), task('ABC-2'), task('ABC-3')])
    await dispatcher.idle()

    expect(dispatcher.state.active).toEqual([])
    expect(dispatcher.state.stops.ABC).toEqual([expect.objectContaining({ before: 'ABC-2', reached: '2026-09-26T12:00:00.000Z' })])
    dispatcher.check()
    await dispatcher.idle()
    expect(launched).toEqual(['ABC/ABC-1'])

    clock.now = new Date('2026-09-27T09:00:00Z')
    dispatcher.check()
    await dispatcher.idle()
    await dispatcher.idle()
    expect(launched).toEqual(['ABC/ABC-1', 'ABC/ABC-2'])
    expect(dispatcher.state.stops.ABC).toBeUndefined()
  })

  it('passes a timed stop it came to after its time without stopping', async () => {
    const { dispatcher, launched, clock, events } = chain()
    dispatcher.addStop('ABC', { before: 'ABC-2', milestone: null, until: '2026-09-26T13:00:00.000Z' })
    await dispatcher.start('ABC')
    await dispatcher.idle()
    clock.now = new Date('2026-09-26T14:00:00Z')
    dispatcher.setTasks('ABC', [task('ABC-1', done), task('ABC-2'), task('ABC-3')])
    await dispatcher.idle()

    expect(launched).toEqual(['ABC/ABC-1', 'ABC/ABC-2'])
    expect(dispatcher.state.stops.ABC).toBeUndefined()
    expect(events).toEqual([])
  })

  it('Start before the time takes the chain past the timed stop it stands at', async () => {
    const { dispatcher, launched } = chain()
    dispatcher.addStop('ABC', { before: 'ABC-2', milestone: null, until: '2026-09-27T09:00:00.000Z' })
    await dispatcher.start('ABC')
    await dispatcher.idle()
    dispatcher.setTasks('ABC', [task('ABC-1', done), task('ABC-2'), task('ABC-3')])
    await dispatcher.idle()

    await dispatcher.start('ABC')
    await dispatcher.idle()
    expect(launched).toEqual(['ABC/ABC-1', 'ABC/ABC-2'])
    expect(dispatcher.state.stops.ABC).toBeUndefined()
  })

  it('starts at the new time when the time of the stop it stands at is changed', async () => {
    const { dispatcher, launched, clock } = chain()
    const id = dispatcher.addStop('ABC', { before: 'ABC-2', milestone: null, until: '2026-09-27T09:00:00.000Z' })
    await dispatcher.start('ABC')
    await dispatcher.idle()
    dispatcher.setTasks('ABC', [task('ABC-1', done), task('ABC-2'), task('ABC-3')])
    await dispatcher.idle()

    dispatcher.timeStop('ABC', id, '2026-09-27T10:00:00.000Z')
    clock.now = new Date('2026-09-27T09:00:00Z')
    dispatcher.check()
    await dispatcher.idle()
    expect(launched).toEqual(['ABC/ABC-1'])

    clock.now = new Date('2026-09-27T10:00:00Z')
    dispatcher.check()
    await dispatcher.idle()
    await dispatcher.idle()
    expect(launched).toEqual(['ABC/ABC-1', 'ABC/ABC-2'])
  })

  it('a stop removed where the chain stands leaves it stopped', async () => {
    const { dispatcher, launched } = chain()
    const id = dispatcher.addStop('ABC', { before: 'ABC-2', milestone: null, until: '2026-09-27T09:00:00.000Z' })
    await dispatcher.start('ABC')
    await dispatcher.idle()
    dispatcher.setTasks('ABC', [task('ABC-1', done), task('ABC-2'), task('ABC-3')])
    await dispatcher.idle()

    dispatcher.removeStop('ABC', id)
    await dispatcher.idle()
    expect(dispatcher.state.active).toEqual([])
    expect(dispatcher.state.stops.ABC).toBeUndefined()
    expect(launched).toEqual(['ABC/ABC-1'])
  })

  it('moves onto the next task when its own leaves the chain', () => {
    const { dispatcher } = chain()
    dispatcher.addStop('ABC', { before: 'ABC-2', milestone: null })
    dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-3')])

    expect(dispatcher.state.stops.ABC).toEqual([expect.objectContaining({ before: 'ABC-3' })])
    expect(dispatcher.orders().ABC?.stops).toEqual([expect.objectContaining({ before: 'ABC-3', milestone: null })])
  })

  it('at the end of a milestone holds the tasks of the next one, a new task of its own milestone going above it', async () => {
    const { dispatcher, launched } = setup()
    dispatcher.setTasks('ABC', [inMilestone('ABC-1', 'v1'), inMilestone('ABC-3', 'v2')])
    dispatcher.addStop('ABC', { before: null, milestone: 'v1' })
    dispatcher.setTasks('ABC', [inMilestone('ABC-1', 'v1'), inMilestone('ABC-3', 'v2'), inMilestone('ABC-4', 'v1')])
    await dispatcher.start('ABC')
    await dispatcher.idle()
    dispatcher.setTasks('ABC', [{ ...inMilestone('ABC-1', 'v1'), status: done }, inMilestone('ABC-3', 'v2'), inMilestone('ABC-4', 'v1')])
    await dispatcher.idle()

    expect(launched).toEqual(['ABC/ABC-1', 'ABC/ABC-4'])
  })

  it('refuses a time already past and a place above a running task', async () => {
    const { dispatcher } = chain()
    expect(() => dispatcher.addStop('ABC', { before: 'ABC-2', milestone: null, until: '2026-09-26T11:00:00.000Z' })).toThrow(
      expect.objectContaining({ notice: expect.objectContaining({ code: 'chain.stopPast' }) }),
    )
    await dispatcher.start('ABC')
    await dispatcher.idle()
    expect(() => dispatcher.addStop('ABC', { before: 'ABC-1', milestone: null })).toThrow(
      expect.objectContaining({ notice: expect.objectContaining({ code: 'chain.stopAboveRunning' }) }),
    )
  })

  it('changes the time of a stop and moves it', () => {
    const { dispatcher } = chain()
    const id = dispatcher.addStop('ABC', { before: 'ABC-2', milestone: null })
    dispatcher.timeStop('ABC', id, '2026-09-27T09:00:00.000Z')
    dispatcher.moveStop('ABC', id, { before: 'ABC-3', milestone: null })

    expect(dispatcher.state.stops.ABC).toEqual([{ id, before: 'ABC-3', milestone: null, until: '2026-09-27T09:00:00.000Z' }])
    dispatcher.timeStop('ABC', id, null)
    expect(dispatcher.state.stops.ABC).toEqual([{ id, before: 'ABC-3', milestone: null }])
  })

  it('takes the stops a dropped task moved with the new order, and neither when the order is refused', () => {
    const { dispatcher } = chain()
    const id = dispatcher.addStop('ABC', { before: 'ABC-2', milestone: null })
    dispatcher.reorder('ABC', ['ABC-1', 'ABC-3', 'ABC-2'], [{ id, before: 'ABC-3', milestone: null }])
    expect(dispatcher.state.stops.ABC).toEqual([{ id, before: 'ABC-3', milestone: null }])

    expect(() => dispatcher.reorder('ABC', ['ABC-1', 'ABC-1'], [{ id, before: 'ABC-2', milestone: null }])).toThrow()
    expect(dispatcher.state.stops.ABC).toEqual([{ id, before: 'ABC-3', milestone: null }])
  })
})
