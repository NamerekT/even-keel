import { describe, expect, it } from 'vitest'
import { done, fakeMachines, setup, task } from './dispatcher.fixture.js'
import { afterDone, failedRun, fakeMain } from './maincheck.fixture.js'
import type { CarrySession } from './model.js'

type Run = ReturnType<typeof setup>

const lanes = (run: Run) => run.dispatcher.state.active.map((chain) => [chain.project, chain.current?.task ?? null])
const ran = (run: Run) => run.events.filter((event) => event.notice.code === 'eventLog.chainEnded')
const red = { state: 'red', failed: [{ kind: 'forgejo', run: failedRun }] } as const

/** ABC waits for new tasks and has run its only one. */
async function emptied(awaits = new Set(['ABC']), options: Parameters<typeof setup>[0] = {}) {
  const run = setup({ awaits, ...options })
  run.dispatcher.setTasks('ABC', [task('ABC-1')])
  await run.dispatcher.start('ABC')
  await run.dispatcher.idle()
  run.dispatcher.setTasks('ABC', [task('ABC-1', done)])
  await run.dispatcher.idle()
  return { ...run, awaits }
}

/** A task appears in ABC's list. */
async function appears(run: Run, id = 'ABC-2') {
  run.dispatcher.setTasks('ABC', [task('ABC-1', done), task(id)])
  await run.dispatcher.idle()
}

describe('Dispatcher and a chain that waits for new tasks (BTN-2666)', () => {
  it('waits in the queue without a place, saying once that it ran out', async () => {
    const run = await emptied()
    expect(lanes(run)).toEqual([])
    expect(run.dispatcher.state.queue).toEqual(['ABC'])
    expect(run.dispatcher.awaiting()).toEqual(['ABC'])

    run.dispatcher.check()
    run.dispatcher.check()
    await run.dispatcher.idle()
    expect(lanes(run)).toEqual([])
    expect(ran(run)).toHaveLength(1)
    expect(run.log.filter((line) => line === 'chain: ABC waits for new tasks')).toHaveLength(1)
  })

  it('ends as before without the setting', async () => {
    const run = await emptied(new Set())
    expect(run.dispatcher.state.queue).toEqual([])
    expect(run.dispatcher.awaiting()).toEqual([])
    expect(run.log).toContain('chain: ABC ended, no task left to run')
  })

  it('takes a new task by itself', async () => {
    const run = await emptied()
    await appears(run)
    expect(lanes(run)).toEqual([['ABC', 'ABC-2']])
    expect(run.dispatcher.state.queue).toEqual([])
    expect(run.dispatcher.awaiting()).toEqual([])
  })

  it('gives its place to another project and takes the new task once a place is free', async () => {
    const run = await emptied()
    run.dispatcher.setTasks('XYZ', [task('XYZ-1')])
    await run.dispatcher.start('XYZ')
    await run.dispatcher.idle()
    expect(lanes(run)).toEqual([['XYZ', 'XYZ-1']])

    await appears(run)
    expect(lanes(run)).toEqual([['XYZ', 'XYZ-1']])
    expect(run.dispatcher.awaiting()).toEqual([])

    run.dispatcher.setTasks('XYZ', [task('XYZ-1', done)])
    await run.dispatcher.idle()
    expect(lanes(run)).toEqual([['ABC', 'ABC-2']])
  })

  it('takes no place on a machine while it waits', async () => {
    const { machines } = fakeMachines({ hub: 1 })
    const run = await emptied(new Set(['ABC']), { machines })
    expect(lanes(run)).toEqual([])
    expect(run.dispatcher.state.queue).toEqual(['ABC'])

    run.dispatcher.setTasks('XYZ', [task('XYZ-1')])
    await run.dispatcher.start('XYZ')
    await run.dispatcher.idle()
    expect(lanes(run)).toEqual([['XYZ', 'XYZ-1']])

    run.dispatcher.setTasks('XYZ', [task('XYZ-1', done)])
    await run.dispatcher.idle()
    await appears(run)
    expect(lanes(run)).toEqual([['ABC', 'ABC-2']])
  })

  it('starts waiting by Start on a project with nothing to run', async () => {
    const run = setup({ awaits: new Set(['ABC']) })
    run.tracker.ABC = []
    await run.dispatcher.start('ABC')
    await run.dispatcher.idle()
    expect(run.dispatcher.awaiting()).toEqual(['ABC'])
    expect(lanes(run)).toEqual([])
    expect(ran(run)).toEqual([])

    await appears(run)
    expect(lanes(run)).toEqual([['ABC', 'ABC-2']])
  })

  it('refuses Start while the task list is not read', async () => {
    const run = setup({ awaits: new Set(['ABC']) })
    await expect(run.dispatcher.start('ABC')).rejects.toThrow()
    expect(run.dispatcher.state.queue).toEqual([])
  })

  it.each([
    ['taking it off the queue', (run: Run) => run.dispatcher.dequeue('ABC')],
    ['Stop', (run: Run) => run.dispatcher.stop('ABC')],
  ])('ends the wait by %s', async (_name, stop) => {
    const run = await emptied()
    stop(run)
    await appears(run)
    expect(lanes(run)).toEqual([])
    expect(run.dispatcher.state.queue).toEqual([])
  })

  it('stops at a stop block above the new task, as a running chain does', async () => {
    const run = await emptied()
    // At the end of a milestone with no task in it, the stop stands above whatever comes.
    run.dispatcher.addStop('ABC', { before: null, milestone: 'v1' })
    await run.dispatcher.idle()
    expect(run.dispatcher.awaiting()).toEqual(['ABC'])

    await appears(run)
    expect(lanes(run)).toEqual([])
    expect(run.dispatcher.state.queue).toEqual([])
    expect(run.dispatcher.state.stops.ABC).toBeUndefined()
    expect(run.launched).toEqual(['ABC/ABC-1'])
  })

  it('keeps waiting over a restart of the service and takes no lane before the list is read', async () => {
    const first = await emptied()
    const run = setup({ awaits: new Set(['ABC']), state: structuredClone(first.dispatcher.state) })
    run.dispatcher.check()
    await run.dispatcher.idle()
    expect(lanes(run)).toEqual([])
    expect(run.dispatcher.state.queue).toEqual(['ABC'])

    run.dispatcher.setTasks('ABC', [task('ABC-1', done)])
    await run.dispatcher.idle()
    expect(lanes(run)).toEqual([])
    expect(ran(run)).toEqual([])

    await appears(run)
    expect(lanes(run)).toEqual([['ABC', 'ABC-2']])
  })

  it('leaves the queue quietly once the setting is turned off', async () => {
    const run = await emptied()
    run.awaits.delete('ABC')
    run.dispatcher.check()
    await run.dispatcher.idle()
    expect(run.dispatcher.state.queue).toEqual([])
    expect(lanes(run)).toEqual([])
    expect(ran(run)).toHaveLength(1)
  })

  it('runs the carry of a release project and waits again', async () => {
    const run = await emptied()
    const carry: CarrySession = { task: 'XYZ-CARRY', into: 'ABC', at: '2026-09-26T12:00:00.000Z', commit: 'rrrrrrrrrr', commits: 1, report: 'carry XYZ' }
    run.dispatcher.carry('XYZ', carry)
    await run.dispatcher.idle()
    expect(lanes(run)).toEqual([['ABC', 'XYZ-CARRY']])
    expect(run.dispatcher.awaiting()).toEqual([])

    run.carried.add('ABC/rrrrrrrrrr')
    run.dispatcher.check()
    await run.dispatcher.idle()
    expect(lanes(run)).toEqual([])
    expect(run.dispatcher.awaiting()).toEqual(['ABC'])
    expect(ran(run)).toHaveLength(1)
  })

  it('leaves its carry to the waiting lane after Start on machines, so running out is not said', async () => {
    const run = setup({ awaits: new Set(['ABC']), machines: fakeMachines({ hub: 1 }).machines })
    run.dispatcher.setTasks('ABC', [task('ABC-1', done)])
    const carry: CarrySession = { task: 'XYZ-CARRY', into: 'ABC', at: '2026-09-26T12:00:00.000Z', commit: 'rrrrrrrrrr', commits: 1, report: 'carry XYZ' }
    run.dispatcher.carry('XYZ', carry)
    run.dispatcher.stop('ABC')
    await run.dispatcher.start('ABC')
    await run.dispatcher.idle()
    expect(lanes(run)).toEqual([['ABC', 'XYZ-CARRY']])

    run.carried.add('ABC/rrrrrrrrrr')
    run.dispatcher.check()
    await run.dispatcher.idle()
    expect(run.dispatcher.awaiting()).toEqual(['ABC'])
    expect(ran(run)).toEqual([])
  })

  it.each([
    ['without machines', undefined],
    ['on machines', () => fakeMachines({ hub: 1, pc: 1 }).machines],
  ])('fixes a main that turns red afterwards and waits again, %s', async (_name, machines) => {
    const run = await afterDone(null, (ci) => (ci.fixTask = false), { awaits: new Set(['ABC']), ...(machines && { machines: machines() }) })
    const { dispatcher, ci, launched } = run
    dispatcher.setTasks('ABC', [task('ABC-1', done), task('ABC-2', done), task('ABC-3', done)])
    await dispatcher.idle()
    expect(dispatcher.awaiting()).toEqual(['ABC'])

    ci.verdict = red
    dispatcher.check()
    await dispatcher.idle()
    expect(launched.at(-1)).toBe('ABC/ABC-FIX')

    ci.verdict = { state: 'pending' }
    ci.merged.add('ABC-FIX')
    dispatcher.check()
    await dispatcher.idle()
    expect(lanes(run)).toEqual([])
    expect(dispatcher.state.queue).toEqual(['ABC'])

    ci.verdict = { state: 'green' }
    dispatcher.setTasks('ABC', [task('ABC-4')])
    await dispatcher.idle()
    expect(launched.at(-1)).toBe('ABC/ABC-4')
  })

  it('does not wait on after the fix when the chain was stopped before main turned red', async () => {
    const { ci, deps } = fakeMain()
    ci.fixTask = false
    const run = setup({ awaits: new Set(['ABC']), main: deps })
    run.dispatcher.setTasks('ABC', [task('ABC-1')])
    await run.dispatcher.start('ABC')
    await run.dispatcher.idle()
    run.dispatcher.setTasks('ABC', [task('ABC-1', done)])
    await run.dispatcher.idle()
    run.dispatcher.stop('ABC')

    ci.verdict = red
    run.dispatcher.check()
    await run.dispatcher.idle()
    ci.merged.add('ABC-FIX')
    ci.verdict = { state: 'pending' }
    run.dispatcher.check()
    await run.dispatcher.idle()
    expect(run.launched).toEqual(['ABC/ABC-1', 'ABC/ABC-FIX'])
    expect(run.dispatcher.state.queue).toEqual([])
  })
})
