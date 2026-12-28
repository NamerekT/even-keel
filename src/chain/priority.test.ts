import { describe, expect, it } from 'vitest'
import { done, fakeMachines, setup, task } from './dispatcher.fixture.js'
import { failedRun, fakeMain } from './maincheck.fixture.js'

type Run = ReturnType<typeof setup>

const lanes = (run: Run) => run.dispatcher.state.active.map((chain) => [chain.project, chain.machine ?? null, chain.current?.task ?? null])

/** ABC-2 and XYZ tasks may run on the hub, ABC-1 only on the PC: XYZ takes the hub while ABC works on the PC. */
async function hubTaken(priority: Record<string, number> = {}) {
  const fakes = fakeMachines({ hub: 1, pc: 1 }, { width: { ABC: 2 }, runs: (_project, id, machine) => (id === 'ABC-1' ? machine === 'pc' : id !== 'ABC-2' || machine === 'hub') })
  const run = setup({ machines: fakes.machines, priority, projects: ['ABC', 'XYZ'] })
  run.dispatcher.setTasks('ABC', [task('ABC-1')])
  run.dispatcher.setTasks('XYZ', [task('XYZ-1'), task('XYZ-2')])
  await run.dispatcher.start('ABC')
  await run.dispatcher.start('XYZ')
  await run.dispatcher.idle()
  expect(lanes(run)).toEqual([['ABC', 'pc', 'ABC-1'], ['XYZ', 'hub', 'XYZ-1']])
  run.dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
  await run.dispatcher.idle()
  return { ...run, bound: fakes.bound }
}

/** XYZ-1 goes to Done. */
async function xyzDone(run: Run) {
  run.dispatcher.setTasks('XYZ', [task('XYZ-1', done), task('XYZ-2')])
  await run.dispatcher.idle()
}

describe("Dispatcher and the projects' priority (BTN-2665)", () => {
  it('leaves a working session alone while a higher project waits for its machine', async () => {
    const run = await hubTaken({ ABC: 2000 })
    expect(lanes(run)).toEqual([['ABC', 'pc', 'ABC-1'], ['XYZ', 'hub', 'XYZ-1']])
    expect(run.stopped).toEqual([])
  })

  it('gives the place up between tasks to a higher project with a task for the machine', async () => {
    const run = await hubTaken({ ABC: 2000 })
    await xyzDone(run)
    expect(lanes(run)).toEqual([['ABC', 'pc', 'ABC-1'], ['ABC', 'hub', 'ABC-2']])
    expect(run.dispatcher.state.queue).toEqual(['XYZ'])
    expect(run.finished).toEqual(['XYZ/XYZ-1'])
    expect(run.log).toContain('chain: XYZ gives its place on machine hub up to ABC, whose priority is higher')
  })

  it('keeps the place to the end of its tasks between equal priorities', async () => {
    const run = await hubTaken()
    await xyzDone(run)
    expect(lanes(run)).toEqual([['ABC', 'pc', 'ABC-1'], ['XYZ', 'hub', 'XYZ-2']])
    expect(run.dispatcher.state.queue).toEqual([])
  })

  it('keeps the place against a lower project', async () => {
    const run = await hubTaken({ ABC: 0 })
    await xyzDone(run)
    expect(lanes(run)).toEqual([['ABC', 'pc', 'ABC-1'], ['XYZ', 'hub', 'XYZ-2']])
  })

  it('queues the projects by priority, then by their order, and a free place goes down the queue', async () => {
    const { machines } = fakeMachines({ hub: 1 })
    const run = setup({ machines, priority: { DEF: 2000, GHI: 2000 }, projects: ['ABC', 'XYZ', 'DEF', 'GHI'] })
    for (const project of ['ABC', 'XYZ', 'DEF', 'GHI']) run.dispatcher.setTasks(project, [task(`${project}-1`), task(`${project}-2`)])
    await run.dispatcher.start('ABC')
    await run.dispatcher.idle()
    await run.dispatcher.start('XYZ')
    await run.dispatcher.start('GHI')
    await run.dispatcher.start('DEF')
    await run.dispatcher.idle()
    expect(run.dispatcher.state.queue).toEqual(['DEF', 'GHI', 'XYZ'])

    run.dispatcher.setTasks('ABC', [task('ABC-1', done), task('ABC-2')])
    await run.dispatcher.idle()
    expect(lanes(run)).toEqual([['DEF', 'hub', 'DEF-1']])
    expect(run.dispatcher.state.queue).toEqual(['GHI', 'ABC', 'XYZ'])
  })

  it('takes a priority changed while the chains run', async () => {
    const priority: Record<string, number> = {}
    const run = await hubTaken(priority)
    priority.ABC = 1001
    await xyzDone(run)
    expect(lanes(run)).toEqual([['ABC', 'pc', 'ABC-1'], ['ABC', 'hub', 'ABC-2']])
  })

  it("gives a free place to a higher project's second lane before a queued lower one", async () => {
    const { machines } = fakeMachines({ hub: 1, pc: 1 }, { width: { XYZ: 2 } })
    const run = setup({ machines, priority: { XYZ: 2000, ABC: 3000 }, projects: ['ABC', 'XYZ', 'DEF'] })
    run.dispatcher.setTasks('ABC', [task('ABC-1')])
    run.dispatcher.setTasks('XYZ', [task('XYZ-1')])
    run.dispatcher.setTasks('DEF', [task('DEF-1')])
    await run.dispatcher.start('ABC')
    await run.dispatcher.start('XYZ')
    await run.dispatcher.start('DEF')
    await run.dispatcher.idle()
    run.dispatcher.setTasks('XYZ', [task('XYZ-1'), task('XYZ-2')])
    run.dispatcher.setTasks('ABC', [task('ABC-1', done)])
    await run.dispatcher.idle()
    expect(lanes(run)).toEqual([['XYZ', 'pc', 'XYZ-1'], ['XYZ', 'hub', 'XYZ-2']])
    expect(run.dispatcher.state.queue).toEqual(['DEF'])
  })

  it('gives the place up without machines too', async () => {
    const run = setup({ priority: { XYZ: 2000 }, projects: ['ABC', 'XYZ'] })
    run.dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
    run.dispatcher.setTasks('XYZ', [task('XYZ-1')])
    await run.dispatcher.start('ABC')
    await run.dispatcher.idle()
    await run.dispatcher.start('XYZ')
    await run.dispatcher.idle()
    expect(run.launched).toEqual(['ABC/ABC-1'])
    run.dispatcher.setTasks('ABC', [task('ABC-1', done), task('ABC-2')])
    await run.dispatcher.idle()
    expect(run.launched).toEqual(['ABC/ABC-1', 'XYZ/XYZ-1'])
    expect(run.dispatcher.state.queue).toEqual(['ABC'])
  })

  it('releases a task it waited to launch and never did', async () => {
    let spent = false
    const fakes = fakeMachines({ hub: 1 })
    fakes.machines.unbind = (_project, id) => delete fakes.bound[id]
    const run = setup({ machines: fakes.machines, priority: { XYZ: 2000 }, projects: ['ABC', 'XYZ'], limitResetOf: (project) => (spent && project === 'ABC' ? '2026-09-27T00:00:00.000Z' : null) })
    run.dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
    run.dispatcher.setTasks('XYZ', [task('XYZ-1')])
    await run.dispatcher.start('ABC')
    await run.dispatcher.idle()
    spent = true
    run.dispatcher.setTasks('ABC', [task('ABC-1', done), task('ABC-2')])
    await run.dispatcher.idle()
    expect(fakes.bound['ABC-2']).toBe('hub')

    await run.dispatcher.start('XYZ')
    run.dispatcher.check()
    await run.dispatcher.idle()
    expect(lanes(run)).toEqual([['XYZ', 'hub', 'XYZ-1']])
    expect(fakes.bound['ABC-2']).toBeUndefined()
  })

  it.each([
    ['whose launch is blocked', { blocked: (project: string) => (project === 'XYZ' ? { code: 'account.signedOut' as const } : undefined) }],
    ['whose limit is spent', { hasLimit: (project: string) => project !== 'XYZ' }],
    ['with a stop block on top', { stop: true }],
  ])('keeps the place against a higher project %s', async (_name, how: { blocked?: (project: string) => { code: 'account.signedOut' } | undefined; hasLimit?: (project: string) => boolean; stop?: boolean }) => {
    const fakes = fakeMachines({ hub: 1 }, { hasLimit: how.hasLimit })
    const run = setup({ machines: fakes.machines, priority: { XYZ: 2000 }, projects: ['ABC', 'XYZ'], blocked: how.blocked })
    run.dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
    run.dispatcher.setTasks('XYZ', [task('XYZ-1')])
    await run.dispatcher.start('ABC')
    await run.dispatcher.idle()
    // Queued by hand: Start itself refuses some of these.
    run.dispatcher.state.queue.push('XYZ')
    if (how.stop) run.dispatcher.addStop('XYZ', { before: 'XYZ-1', milestone: null })
    run.dispatcher.setTasks('ABC', [task('ABC-1', done), task('ABC-2')])
    await run.dispatcher.idle()
    expect(lanes(run)).toEqual([['ABC', 'hub', 'ABC-2']])
    expect(run.dispatcher.state.queue).toEqual(['XYZ'])
  })

  it("keeps the place through the verdict on its own push and the fix of its red main", async () => {
    const { ci, deps } = fakeMain()
    ci.fixTask = false
    const fakes = fakeMachines({ hub: 1 })
    const run = setup({ machines: fakes.machines, main: deps, priority: { XYZ: 2000 }, projects: ['ABC', 'XYZ'] })
    run.dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
    run.dispatcher.setTasks('XYZ', [task('XYZ-1')])
    await run.dispatcher.start('ABC')
    await run.dispatcher.idle()
    await run.dispatcher.start('XYZ')
    run.dispatcher.setTasks('ABC', [task('ABC-1', done), task('ABC-2')])
    await run.dispatcher.idle()
    expect(run.launched).toEqual(['ABC/ABC-1'])
    expect(lanes(run)).toEqual([['ABC', 'hub', null]])

    ci.verdict = { state: 'red', failed: [{ kind: 'forgejo', run: failedRun }] }
    run.dispatcher.check()
    await run.dispatcher.idle()
    expect(run.launched).toEqual(['ABC/ABC-1', 'ABC/ABC-FIX'])
  })

  it('gives the place up once its own push is green', async () => {
    const { ci, deps } = fakeMain()
    const fakes = fakeMachines({ hub: 1 })
    const run = setup({ machines: fakes.machines, main: deps, priority: { XYZ: 2000 }, projects: ['ABC', 'XYZ'] })
    run.dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
    run.dispatcher.setTasks('XYZ', [task('XYZ-1')])
    await run.dispatcher.start('ABC')
    await run.dispatcher.idle()
    await run.dispatcher.start('XYZ')
    run.dispatcher.setTasks('ABC', [task('ABC-1', done), task('ABC-2')])
    await run.dispatcher.idle()

    ci.verdict = { state: 'green' }
    run.dispatcher.check()
    await run.dispatcher.idle()
    expect(lanes(run)).toEqual([['XYZ', 'hub', 'XYZ-1']])
    expect(run.dispatcher.state.queue).toEqual(['ABC'])
  })
})
