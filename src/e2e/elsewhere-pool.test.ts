import { existsSync, readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { taskSession } from '../../web/src/state.js'
import type { AccountHome } from '../account/homes.js'
import { commitAndMerge, Gate, parked, type Turn } from './agent.fixture.js'
import { Elsewhere } from './elsewhere.fixture.js'
import { Harness, PROJECT_ID } from './service.fixture.js'
import { scaled } from '../../test/slow-runner.js'

// The scripted agent hands the shell an empty environment: on macOS /bin/sh then finds no `node` on its default PATH.
const nodeCommand = (script: string) => [process.execPath, script].map((path) => `"${path.replaceAll('\\', '/')}"`).join(' ')

interface PoolRow {
  id: string
  own: boolean
  enabled: boolean
}

/** The chain of a project whose pool is the hub's own machine and a machine elsewhere (BTN-1868). */
describe("the chain of a machine pool's project", { timeout: scaled(180_000) }, () => {
  let run: Harness
  let elsewhere: Elsewhere

  beforeEach(() => {
    run = new Harness()
    run.forge = true
    elsewhere = new Elsewhere(run)
  })

  afterEach(async () => {
    await elsewhere.stop()
    await run.stop()
  })

  const launches = () => run.agent.calls.filter((call) => call.kind === 'launch')
  const there = (cwd: string) => cwd.startsWith(elsewhere.checkout + sep) || cwd.startsWith(`${elsewhere.checkout}/`)

  /** The hub on the board's tasks with the machine joined and connected, both machines in the project's pool. */
  async function pooled(prepared?: () => void): Promise<{ machine: string; own: string }> {
    await run.start(() => {
      elsewhere.prepare()
      prepared?.()
    })
    const machine = await elsewhere.join()
    await run.post('machines/connect', { project: PROJECT_ID, machine, clone: true })
    let rows: PoolRow[] = []
    await run.until(() => {
      void run.answer<{ machines: PoolRow[] }>('machines/pool', { project: PROJECT_ID }).then((answer) => (rows = answer.machines))
      return rows.some((row) => row.id === machine && row.enabled)
    }, 'the machine connected', { step: 500 })
    return { machine, own: rows.find((row) => row.own)!.id }
  }

  it("runs two tasks of a project of width 2 on two machines, never both in the hub's own folder while it has places left (BTN-1569)", async () => {
    const gate = new Gate()
    run.config.parallel = 3
    for (const task of ['ABC-1', 'ABC-2']) {
      run.board.add(task)
      run.agent.script(task, parked(gate, commitAndMerge(`${task}.txt`)))
    }
    await pooled()
    run.service.configStore.saveWidth(PROJECT_ID, 2)
    await run.startChain(PROJECT_ID)
    await run.until(() => launches().length === 2, 'both lanes launched', { limitMs: 10 * 60_000 })

    expect(launches().map((call) => there(call.cwd)).sort()).toEqual([false, true])
    gate.open()
    await run.until(() => run.board.status('ABC-1') === 'Done' && run.board.status('ABC-2') === 'Done', 'both tasks done', { limitMs: 10 * 60_000 })
  })

  it("cuts the project's width to the machines left once a machine of its two is revoked, not once it is turned off in the pool (BTN-1571)", async () => {
    const { machine } = await pooled()
    run.service.configStore.saveWidth(PROJECT_ID, 2)
    // Turned off in the pool, a machine still counts: only one gone from the list cuts the width.
    await run.post('machines/enable', { project: PROJECT_ID, machine, enabled: false })
    await run.pass(5_000)
    expect(run.service.configStore.current.settings[PROJECT_ID]?.width).toBe(2)

    await run.post('machines/revoke', { machine })
    await run.until(() => run.service.configStore.current.settings[PROJECT_ID]?.width === 1, 'the width cut to the machines left')
    expect(run.log).toContain('config: project ABC runs 1 task(s) at once, not 2: it has 1 machine(s) now')
  })

  it('refuses a drag of a task between the running tasks of two machines, and takes one far from them past a task that got ready above one (BTN-1611, BTN-1643)', async () => {
    const gate = new Gate()
    const tasks = ['ABC-1', 'ABC-2', 'ABC-3', 'ABC-4', 'ABC-5']
    for (const task of tasks) {
      run.board.add(task)
      run.agent.script(task, parked(gate, commitAndMerge(`${task}.txt`)))
    }
    await pooled()
    run.service.configStore.saveWidth(PROJECT_ID, 2)
    await run.post('chain/skip', { project: PROJECT_ID, task: 'ABC-2' })
    await run.startChain(PROJECT_ID)
    await run.until(() => launches().length === 2, 'both lanes launched', { limitMs: 10 * 60_000 })
    expect(launches().map((call) => call.task).sort()).toEqual(['ABC-1', 'ABC-3'])
    // Ready again above the running ABC-3, it waits for a free machine.
    await run.post('chain/unskip', { project: PROJECT_ID, task: 'ABC-2' })
    await run.pass(5_000)

    const order = () => run.service.dispatcher.state.orders[PROJECT_ID]
    await run.post('chain/order', { project: PROJECT_ID, order: ['ABC-1', 'ABC-2', 'ABC-3', 'ABC-5', 'ABC-4'] })
    expect(order()).toEqual(['ABC-1', 'ABC-2', 'ABC-3', 'ABC-5', 'ABC-4'])
    expect(await run.refused('chain/order', { project: PROJECT_ID, order: ['ABC-1', 'ABC-2', 'ABC-4', 'ABC-3', 'ABC-5'] })).toMatchObject({ code: 'chain.currentFirst', params: { task: 'ABC-3' } })
    expect(order()).toEqual(['ABC-1', 'ABC-2', 'ABC-3', 'ABC-5', 'ABC-4'])
    expect(launches()).toHaveLength(2)
    gate.open()
  })

  it("shows on a closed task's card its latest session on the hub, not the older one of the machine elsewhere listed after it (BTN-1626)", async () => {
    run.board.add('ABC-1')
    const half: Turn = async ({ task, cwd, git }) => {
      await writeFile(join(cwd, 'half.txt'), `${task}\n`)
      await git('add', 'half.txt')
      await git('commit', '-m', `[${task}] Half`)
      await git('push', 'origin', 'HEAD')
      return { say: 'Half of it; the rest goes on the hub.' }
    }
    const gate = new Gate()
    run.agent.script('ABC-1', half, parked(gate, commitAndMerge('ABC-1.txt')))
    const { machine, own } = await pooled()
    await run.post('task/run', { task: 'ABC-1', machines: [machine] })
    await run.startChain(PROJECT_ID)
    const shown = () => run.service.getState().sessions.find((view) => view.task === 'ABC-1')
    await run.until(() => shown()?.lamp === 'waiting', 'the page shows the ended turn of ABC-1 on the machine', { limitMs: 10 * 60_000 })

    // The machine gone, the task is moved by hand onto the hub, which finishes it.
    elsewhere.offLink()
    await run.until(() => !run.service.machineLink.network.connected(machine), 'the machine off the link')
    await run.post('task/run', { task: 'ABC-1', machines: [own] })
    await run.post('chain/reassign', { project: PROJECT_ID, task: 'ABC-1' })
    // Done before the hub's monitor lists its session, the cleanup would not see it to stop (BTN-1880).
    await run.until(() => launches().length === 2 && run.service.agents.some((agent) => agent.sessionId === launches()[1]!.sessionId), "the hub's session listed", { limitMs: 10 * 60_000 })
    gate.open()
    await run.until(() => run.board.status('ABC-1') === 'Done', 'ABC-1 done on the hub', { limitMs: 10 * 60_000 })
    await elsewhere.backOnLink()

    const [first, second] = launches()
    expect([there(first!.cwd), there(second!.cwd)]).toEqual([true, false])
    const listed = () => run.service.getState().sessions.filter((view) => view.task === 'ABC-1').map((view) => view.sessionId)
    await run.until(() => listed().length === 2, `both sessions of ABC-1 listed: ${JSON.stringify(listed())}`)
    const lamps = () => run.service.getState().sessions.filter((view) => view.task === 'ABC-1').map((view) => view.lamp)
    // The chain leaves the session it moved off alone (invariant 1): it ends on the machine by hand.
    await run.agent.stop({ key: 'script', agent: 'claude' } as AccountHome, { agentId: '', sessionId: first!.sessionId })
    await run.until(() => lamps().every((lamp) => lamp === 'finished'), `both sessions of ABC-1 finished: ${JSON.stringify(lamps())}`, { limitMs: 10 * 60_000 })
    expect(listed()).toEqual([second!.sessionId, first!.sessionId])
    expect(taskSession(run.service.getState().sessions, 'ABC-1')?.sessionId).toBe(second!.sessionId)
  })

  it("runs the commands after a green main in the hub's checkout too when the machine elsewhere landed it, and none on a machine that turned them off (BTN-1597)", async () => {
    const script = join(run.dir, 'after.js')
    const marks = join(run.dir, 'after.log')
    await writeFile(script, `require('fs').appendFileSync(${JSON.stringify(marks)}, process.cwd() + '\\n')\n`)
    run.project.commands = { afterGreen: [nodeCommand(script)] }
    const ran = () => (existsSync(marks) ? readFileSync(marks, 'utf8').split('\n').filter(Boolean) : [])
    const onHub = () => ran().filter((cwd) => !there(`${cwd}/`)).length
    const onMachine = () => ran().filter((cwd) => there(`${cwd}/`)).length
    run.board.add('ABC-1')
    run.board.add('ABC-2', 'ABC-1')
    run.agent.script('ABC-1', commitAndMerge('one.txt'))
    run.agent.script('ABC-2', commitAndMerge('two.txt'))
    run.ci.outcome = (subject) => (subject.includes('ABC-1') ? 'running' : 'success')
    const { machine } = await pooled()
    for (const task of ['ABC-1', 'ABC-2']) await run.post('task/run', { task, machines: [machine] })
    // Off main at the landing, the hub's checkout is left behind it; back on main before the green, it is still behind.
    run.git('checkout', '-q', '--detach')
    await run.startChain(PROJECT_ID)
    await run.until(() => run.log.some((line) => line.includes('after the landing of ABC-1: main is left, the checkout is off main')), "the hub's checkout left behind", { limitMs: 10 * 60_000 })
    await run.until(() => run.ci.runOf('ABC-1') !== undefined, 'the push of ABC-1 taken by the CI')
    run.git('checkout', '-q', 'main')
    run.ci.finish('ABC-1', 'success')

    await run.until(() => onHub() === 1 && onMachine() === 1, `the commands after ABC-1 on both machines: ${JSON.stringify(ran())}`, { limitMs: 10 * 60_000 })
    await run.post('machines/settings', { project: PROJECT_ID, machine, settings: { afterGreenOff: true } })
    await run.until(() => onHub() === 2, `the commands after ABC-2 on the hub: ${JSON.stringify(ran())}`, { limitMs: 10 * 60_000 })
    await run.pass(60_000)
    expect(onMachine()).toBe(1)
  })
})
