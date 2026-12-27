import { describe, expect, it } from 'vitest'
import { chainMachines } from '../machine/chain-machines.js'
import { notice } from '../notice/notice.js'
import { done, setup, task } from './dispatcher.fixture.js'
import { newChain } from './model.js'

/** The hub's machines through the real `chainMachines`, the own `pc` and `server` elsewhere, with pins by task (BTN-1623). */
function pinnedMachines(pins: Record<string, string[]>, width = 1, lacking: string[] = [], off = new Set<string>()) {
  const launched = new Set<string>()
  const online = new Set(['server'])
  const bound: Record<string, string> = {}
  const machines = chainMachines({
    own: () => 'pc',
    parallel: () => 1,
    peers: () => (online.has('server') ? [{ id: 'server', capacity: 1 }] : []),
    pool: () => ['pc', 'server'].filter((id) => !off.has(id)),
    listed: () => ['pc', 'server'],
    width: () => width,
    machineOf: (_project, id) => bound[id],
    revoked: () => false,
    connected: (machine) => online.has(machine),
    agentOf: () => 'claude',
    agents: () => ['claude'],
    pinned: (_project, id) => pins[id],
    lacks: (_project, _task, machine) => lacking.includes(machine),
    launched: (_project, id) => launched.has(id),
    bind: (_project, id, machine) => {
      bound[id] = machine
    },
    unbind: (_project, id, machine) => {
      if (bound[id] !== machine || launched.has(id)) return false
      delete bound[id]
      return true
    },
  })
  return { machines, online, bound, launched }
}

const lanesOf = (run: ReturnType<typeof setup>) => run.dispatcher.state.active.map((chain) => [chain.machine, chain.current?.task ?? null])

describe('a task pinned to machines (BTN-1623)', () => {
  it('goes only to its machine; the lane elsewhere passes it over and takes the next one', async () => {
    const { machines, bound } = pinnedMachines({ 'ABC-1': ['server'] }, 2)
    const run = setup({ machines })
    run.dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
    await run.dispatcher.start('ABC')
    await run.dispatcher.idle()
    expect(lanesOf(run)).toEqual([['pc', 'ABC-2'], ['server', 'ABC-1']])
    expect(bound).toEqual({ 'ABC-2': 'pc', 'ABC-1': 'server' })
  })

  it('is taken by its own machine as any task; with no pin each machine takes the next', async () => {
    const { machines } = pinnedMachines({ 'ABC-1': ['pc'] }, 2)
    const run = setup({ machines })
    run.dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
    await run.dispatcher.start('ABC')
    await run.dispatcher.idle()
    expect(lanesOf(run)).toEqual([['pc', 'ABC-1'], ['server', 'ABC-2']])
  })

  it('waits while its machine is away, with what depends on it; the chain goes on and the machine takes it once back', async () => {
    const { machines, online } = pinnedMachines({ 'ABC-1': ['server'] })
    online.delete('server')
    const run = setup({ machines })
    run.dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2', undefined, 'ABC-1'), task('ABC-3')])
    await run.dispatcher.start('ABC')
    await run.dispatcher.idle()
    expect(lanesOf(run)).toEqual([['pc', 'ABC-3']])

    run.dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2', undefined, 'ABC-1'), task('ABC-3', done)])
    await run.dispatcher.idle()
    expect(lanesOf(run)).toEqual([])
    expect(run.dispatcher.state.queue).toEqual(['ABC'])
    expect(run.log).toContain('chain: ABC waits for a machine that may take its next task')
    expect(run.launched).toEqual(['ABC/ABC-3'])

    online.add('server')
    run.dispatcher.check()
    await run.dispatcher.idle()
    expect(lanesOf(run)).toEqual([['server', 'ABC-1']])
  })

  it('waits while its machine is turned off in the project; the chain goes on and the machine takes it once turned on (BTN-2424)', async () => {
    const off = new Set(['server'])
    const { machines } = pinnedMachines({ 'ABC-1': ['server'] }, 2, [], off)
    const run = setup({ machines })
    run.dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
    await run.dispatcher.start('ABC')
    await run.dispatcher.idle()
    expect(lanesOf(run)).toEqual([['pc', 'ABC-2']])
    expect([machines.listed!('ABC', 'server'), machines.listed!('ABC', 'pc'), machines.listed!('ABC', 'other')]).toEqual(['off', 'on', undefined])

    off.clear()
    run.dispatcher.check()
    await run.dispatcher.idle()
    expect(lanesOf(run)).toEqual([['pc', 'ABC-2'], ['server', 'ABC-1']])
  })

  it('stays with the machine it launched on when the pin names another: only Reassign moves it', async () => {
    const pins: Record<string, string[]> = {}
    const { machines, bound, launched } = pinnedMachines(pins, 2)
    bound['ABC-1'] = 'server'
    launched.add('ABC-1')
    pins['ABC-1'] = ['pc']
    const run = setup({ machines })
    run.dispatcher.setTasks('ABC', [task('ABC-1'), task('ABC-2')])
    await run.dispatcher.start('ABC')
    await run.dispatcher.idle()
    expect(lanesOf(run)).toEqual([['pc', 'ABC-2'], ['server', 'ABC-1']])
  })

  it('leaves the machine that holds it without a launch when the pin names another (BTN-2120)', async () => {
    const { machines, bound } = pinnedMachines({ 'ABC-1': ['pc'] })
    bound['ABC-1'] = 'server'
    const run = setup({ machines })
    run.dispatcher.setTasks('ABC', [task('ABC-1')])
    await run.dispatcher.start('ABC')
    await run.dispatcher.idle()
    expect(lanesOf(run)).toEqual([['pc', 'ABC-1']])
    expect(bound).toEqual({ 'ABC-1': 'pc' })
  })

  describe('refused by its machine (BTN-2120)', () => {
    const absent = notice('machines.accountAbsent', { account: 'john@example.com', machine: 'server', name: 'Server' })

    /** ABC-1 pinned to the server, whose lane took it from the queue and paused on an account it does not have. */
    async function refused() {
      const pins: Record<string, string[]> = { 'ABC-1': ['server'] }
      const lacking = ['server']
      const runsUnread = new Set<string>()
      const { machines, bound, online } = pinnedMachines(pins, 1, lacking)
      const run = setup({ machines, runsUnread, blocked: (_project, id, lane) => (id === 'ABC-1' && lane === 'server' && lacking.includes('server') ? absent : undefined) })
      run.dispatcher.state.queue.push('ABC')
      run.dispatcher.setTasks('ABC', [task('ABC-1')])
      await run.dispatcher.idle()
      return { run, pins, bound, online, lacking, runsUnread }
    }

    it('waits there, the lane paused, while no other machine may take it', async () => {
      const { run, bound } = await refused()
      expect(run.dispatcher.state.active).toMatchObject([{ machine: 'server', paused: true, current: null, error: absent }])
      expect(bound).toEqual({ 'ABC-1': 'server' })
    })

    it.each([['names another machine', ['pc']], ['is cleared', []]])('goes on elsewhere though the machine has not read the run yet when its pin %s (BTN-2135)', async (_what, pin) => {
      const { run, pins, runsUnread } = await refused()
      pins['ABC-1'] = pin
      runsUnread.add('ABC-1')
      run.dispatcher.check()
      await run.dispatcher.idle()
      expect(lanesOf(run).map(([machine]) => machine)).toEqual(['pc'])
      runsUnread.clear()
      run.dispatcher.check()
      await run.dispatcher.idle()
      expect(run.launched).toEqual(['ABC/ABC-1'])
    })

    it('goes on there by itself once the account came to the machine (BTN-2560)', async () => {
      const { run, lacking } = await refused()
      lacking.length = 0
      run.dispatcher.check()
      await run.dispatcher.idle()
      expect(lanesOf(run)).toEqual([['server', 'ABC-1']])
      expect(run.launched).toEqual(['ABC/ABC-1'])
    })

    it('goes on elsewhere when its pin moved as the account came to the machine (BTN-2135)', async () => {
      const { run, pins, lacking } = await refused()
      lacking.length = 0
      pins['ABC-1'] = ['pc']
      run.dispatcher.check()
      await run.dispatcher.idle()
      expect(lanesOf(run)).toEqual([['pc', 'ABC-1']])
    })

    it('the lane ends though the task was let go before (BTN-2135)', async () => {
      const { run, pins, bound } = await refused()
      delete bound['ABC-1']
      pins['ABC-1'] = ['pc']
      run.dispatcher.check()
      await run.dispatcher.idle()
      expect(lanesOf(run)).toEqual([['pc', 'ABC-1']])
    })

    it.each([['names another machine', ['pc']], ['is cleared', []]])('goes on elsewhere by itself once its pin %s', async (_what, pin) => {
      const { run, pins, bound } = await refused()
      pins['ABC-1'] = pin
      run.dispatcher.check()
      await run.dispatcher.idle()
      expect(lanesOf(run)).toEqual([['pc', 'ABC-1']])
      expect(bound).toEqual({ 'ABC-1': 'pc' })
      expect(run.launched).toEqual(['ABC/ABC-1'])
    })

    it('a lane paused for another reason stays paused, its task let go all the same', async () => {
      const pins: Record<string, string[]> = { 'ABC-1': ['pc'] }
      const { machines, bound } = pinnedMachines(pins, 1, ['server'])
      const run = setup({ machines })
      run.dispatcher.state.active.push({ ...newChain('ABC'), machine: 'server', paused: true, error: notice('chain.unknownProject', { project: 'ABC' }) })
      bound['ABC-1'] = 'server'
      run.dispatcher.setTasks('ABC', [task('ABC-1')])
      run.dispatcher.check()
      await run.dispatcher.idle()
      expect(run.dispatcher.state.active).toMatchObject([{ machine: 'server', paused: true, error: { code: 'chain.unknownProject' } }])
      expect(bound).toEqual({})
    })
  })
})
