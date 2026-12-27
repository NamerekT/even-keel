import { describe, expect, it } from 'vitest'
import { cannotRun } from '../machine/block-names.js'
import { chainMachines } from '../machine/chain-machines.js'
import { notice } from '../notice/notice.js'
import { done, setup, task } from './dispatcher.fixture.js'
import { failedRun, fakeMain } from './maincheck.fixture.js'
import { newChain } from './model.js'

const signedOut = notice('account.signedOut', { account: 'john@example.com' })
const red = { state: 'red', failed: [{ kind: 'forgejo', run: failedRun }] } as const

/** The hub's `own` machine and `pc` elsewhere through the real `chainMachines`, with the sign-in lapsed on `out`. */
function twoMachines(...lapsed: string[]) {
  const out = new Set(lapsed)
  const launched = new Set<string>()
  const bound: Record<string, string> = {}
  const launchedThere = (id: string, machine: string) => launched.has(`${id}@${machine}`)
  const machines = chainMachines({
    own: () => 'own',
    parallel: () => 1,
    peers: () => [{ id: 'pc', capacity: 1 }],
    pool: () => ['own', 'pc'],
    width: () => 2,
    machineOf: (_project, id) => bound[id],
    revoked: () => false,
    connected: () => true,
    agentOf: () => 'claude',
    agents: () => ['claude'],
    lacks: (_project, id, machine) =>
      cannotRun(out.has(machine) ? signedOut : undefined, () => bound[id] === machine && launchedThere(id, machine)),
    bind: (_project, id, machine) => {
      bound[id] = machine
    },
    unbind: (_project, id, machine) => {
      if (bound[id] !== machine || launchedThere(id, machine)) return false
      delete bound[id]
      return true
    },
  })
  const blocked = (_project: string, id?: string, lane?: string) => (id !== undefined && out.has(lane ?? 'own') ? signedOut : undefined)
  return { machines, out, bound, launched, blocked }
}

type Run = ReturnType<typeof setup>

const lanes = (run: Run) => run.dispatcher.state.active.map((chain) => [chain.machine ?? 'own', chain.current?.task ?? null, chain.paused])

async function started(hub: ReturnType<typeof twoMachines>, tasks: string[]) {
  const run = setup({ machines: hub.machines, blocked: hub.blocked })
  run.dispatcher.setTasks('ABC', tasks.map((id) => task(id)))
  await run.dispatcher.start('ABC')
  await run.dispatcher.idle()
  return run
}

async function checked(run: Run) {
  run.dispatcher.check()
  await run.dispatcher.idle()
}

describe('a machine whose sign-in lapsed (EKR-269)', () => {
  it.each(['own', 'pc'])('%s takes no lane, and the project goes on on the other, not paused', async (lapsed) => {
    const other = lapsed === 'own' ? 'pc' : 'own'
    const run = await started(twoMachines(lapsed), ['ABC-1', 'ABC-2'])
    expect(lanes(run)).toEqual([[other, 'ABC-1', false]])

    run.dispatcher.setTasks('ABC', [task('ABC-1', done), task('ABC-2')])
    await checked(run)
    expect(lanes(run)).toEqual([[other, 'ABC-2', false]])
  })

  it('starts paused when no machine is signed in, and goes on once one is (BTN-2560)', async () => {
    const hub = twoMachines('own', 'pc')
    const run = setup({ machines: hub.machines, blocked: hub.blocked })
    run.dispatcher.setTasks('ABC', [task('ABC-1')])
    await run.dispatcher.start('ABC')
    await run.dispatcher.idle()
    expect(run.dispatcher.state.active[0]).toMatchObject({ paused: true, error: { code: 'account.signedOut' } })
    expect(run.launched).toEqual([])

    hub.out.clear()
    await checked(run)
    expect(run.launched).toEqual(['ABC/ABC-1'])
  })

  it('ends a lane paused on a task it never started once another machine is signed in', async () => {
    const hub = twoMachines('own', 'pc')
    const run = setup({ machines: hub.machines, blocked: hub.blocked })
    run.dispatcher.state.queue.push('ABC')
    run.dispatcher.setTasks('ABC', [task('ABC-1')])
    await run.dispatcher.idle()
    expect(lanes(run)).toEqual([['own', null, true]])

    hub.out.delete('pc')
    await checked(run)
    expect(lanes(run)).toEqual([['pc', 'ABC-1', false]])
    expect(hub.bound).toEqual({ 'ABC-1': 'pc' })
  })

  it('keeps a task it already started, paused there', async () => {
    const hub = twoMachines('pc')
    hub.bound['ABC-1'] = 'pc'
    hub.launched.add('ABC-1@pc')
    const run = setup({ machines: hub.machines, blocked: hub.blocked })
    run.dispatcher.state.active.push({ ...newChain('ABC'), machine: 'pc' })
    run.dispatcher.setTasks('ABC', [task('ABC-1')])
    await run.dispatcher.idle()
    expect(lanes(run)).toEqual([['pc', null, true]])
    expect(hub.bound).toEqual({ 'ABC-1': 'pc' })
  })
})

describe('the fix of a red main and a lapsed sign-in (EKR-269)', () => {
  function redMain(hub: ReturnType<typeof twoMachines>) {
    const { ci, deps } = fakeMain(null)
    ci.fixTask = false
    const run = setup({ main: deps, machines: hub.machines, blocked: hub.blocked })
    return { ...run, ci }
  }

  /** ABC-1 is done on the first lane and main turns red while its verdict is awaited. */
  async function turnedRed(hub: ReturnType<typeof twoMachines>, before: () => void = () => {}) {
    const run = redMain(hub)
    run.dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
    await run.dispatcher.start('ABC')
    await run.dispatcher.idle()
    run.dispatcher.setTasks('ABC', [task('ABC-1', done), task('ABC-2')])
    await run.dispatcher.idle()
    before()
    run.ci.verdict = red
    await checked(run)
    return run
  }

  it('goes to a machine signed in', async () => {
    const hub = twoMachines('own')
    const run = await turnedRed(hub)
    expect(hub.bound['ABC-FIX']).toBe('pc')
    expect(run.fixes.map((fix) => fix.name)).toEqual(['ABC-FIX'])
  })

  it('bound to a machine that signed out before it started goes to the other one', async () => {
    const hub = twoMachines()
    hub.bound['ABC-FIX'] = 'pc'
    hub.out.add('pc')
    const run = redMain(hub)
    run.dispatcher.state.active.push({ ...newChain('ABC'), machine: 'pc', fixOnly: true, paused: true, error: signedOut, refused: 'ABC-FIX' })
    run.dispatcher.state.ci.ABC = { fix: { task: 'ABC-FIX', commit: 'bbbbbbbbbb', report: 'main is red' } } as never
    run.dispatcher.setTasks('ABC', [task('ABC-1')])
    await checked(run)
    expect(hub.bound['ABC-FIX']).toBe('own')
    expect(run.fixes.map((fix) => fix.name)).toEqual(['ABC-FIX'])
    expect(lanes(run).map(([machine]) => machine)).not.toContain('pc')
  })
})
