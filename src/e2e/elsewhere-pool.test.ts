import { existsSync, readFileSync, realpathSync, renameSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { taskSession } from '../../web/src/state.js'
import type { AccountHome } from '../account/homes.js'
import { BuiltinStore } from '../builtin/store.js'
import type { DispatcherDeps } from '../chain/model.js'
import { readWarmPings } from '../sessions/warm-pings.js'
import { KEPT_TEXT } from '../taskmcp/machine.js'
import { checkpoint, commitAndMerge, ends, Gate, parked, type Turn, type TurnContext } from './agent.fixture.js'
import { Elsewhere, type JoinOptions } from './elsewhere.fixture.js'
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
  const inside = (cwd: string, root: string) => cwd.startsWith(root + sep) || cwd.startsWith(`${root}/`)
  // A command's own process.cwd() is the real path: macOS's temp folder /var/folders is /private/var/folders.
  const there = (cwd: string) => inside(cwd, elsewhere.checkout) || (existsSync(elsewhere.checkout) && inside(cwd, realpathSync(elsewhere.checkout)))

  /** The hub on the board's tasks with the machine joined and connected, both machines in the project's pool. */
  async function pooled(prepared?: () => void, join?: JoinOptions): Promise<{ machine: string; own: string }> {
    await run.start(() => {
      elsewhere.prepare()
      prepared?.()
    })
    const machine = await elsewhere.join(join)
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

  it("leaves a machine whose sign-in is gone without a lane and runs the project on the hub, not paused (EKR-269)", async () => {
    const gate = new Gate()
    run.config.parallel = 3
    // Signed out on the machine alone: its folder of the hub's account has a name of its own.
    run.agent.statuses.set('work', { email: 'script@example.com', loggedIn: false })
    for (const task of ['ABC-1', 'ABC-2']) {
      run.board.add(task)
      run.agent.script(task, parked(gate, commitAndMerge(`${task}.txt`)))
    }
    const { machine } = await pooled(() => renameSync(join(elsewhere.dir, 'accounts', 'script'), join(elsewhere.dir, 'accounts', 'work')))
    await run.until(() => run.service.machineLink.network.port(machine)?.launchBlock(PROJECT_ID, 'ABC-1')?.code === 'account.signedOut', 'the machine tells its sign-in is gone')
    run.service.configStore.saveWidth(PROJECT_ID, 2)
    await run.startChain(PROJECT_ID)
    await run.until(() => launches().length === 1, 'the first task launched', { limitMs: 10 * 60_000 })
    await run.pass(60_000)

    expect(run.service.getState().chain.active.map((lane) => [lane.paused, lane.current?.task])).toEqual([[false, 'ABC-1']])
    gate.open()
    await run.until(() => run.board.status('ABC-2') === 'Done', 'ABC-2 done', { limitMs: 10 * 60_000 })
    expect(launches().map((call) => [call.task, there(call.cwd)])).toEqual([['ABC-1', false], ['ABC-2', false]])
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
    await run.until(() => launches().length === 2, "the hub's session launched", { limitMs: 10 * 60_000 })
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

  describe('a session that ends with CHANGE MACHINE (BTN-2513)', () => {
    const lane = () => run.service.dispatcher.state.active[0]
    const nameOf = (machine: string) => run.service.machineLink.network.names()[machine] ?? machine
    const moves = () => run.service.launches.filter((entry) => entry.reason === 'changeMachine')
    const branches = (repo: string) => run.gitIn(repo, 'branch', '--format=%(refname:short)').split('\n').filter((name) => name.startsWith('abc-1/'))
    const isDone = () => run.board.status('ABC-1') === 'Done'

    it("gives the task to the machine elsewhere: the hub's folder and branch go, a new session does it there, and the chain goes on", async () => {
      run.board.add('ABC-1')
      run.board.add('ABC-2', 'ABC-1')
      run.agent.script('ABC-1', ends({ changeMachine: { to: 'elsewhere', why: 'the scanner is there' } }), commitAndMerge('one.txt'))
      run.agent.script('ABC-2', commitAndMerge('two.txt'))
      const { machine, own } = await pooled()
      await run.startChain(PROJECT_ID)
      await run.until(isDone, 'ABC-1 done elsewhere', { limitMs: 10 * 60_000 })

      const [first, second] = launches()
      expect([there(first!.cwd), there(second!.cwd)]).toEqual([false, true])
      expect(second!.sessionId).not.toBe(first!.sessionId)
      expect(first!.prompt).toContain(nameOf(own))
      expect(first!.prompt).toContain('CHANGE MACHINE:')
      expect(second!.prompt).toContain(`${nameOf(machine)} (`)
      expect(existsSync(first!.cwd)).toBe(false)
      expect(branches(run.repo)).toEqual([])
      expect(moves()).toMatchObject([{ task: 'ABC-1', sessionId: first!.sessionId, to: [machine], why: 'the scanner is there' }])
      expect(run.service.runOfTask(PROJECT_ID, 'ABC-1')?.machines).toEqual([machine])
      await run.until(() => run.board.status('ABC-2') === 'Done', 'the chain going on', { limitMs: 10 * 60_000 })
    })

    it('sees the move from the machine elsewhere to the hub through after a lost link and a restart of the hub', async () => {
      run.board.add('ABC-1')
      const { machine, own } = await pooled()
      run.agent.script('ABC-1', ends({ changeMachine: { to: nameOf(own), why: 'the installer' } }), commitAndMerge('one.txt'))
      await run.post('machines/enable', { project: PROJECT_ID, machine: own, enabled: false })
      const { machine: port } = (run.service.dispatcher as unknown as { deps: DispatcherDeps }).deps
      const finish = port.finish.bind(port)
      vi.spyOn(port, 'finish').mockImplementationOnce(async (...args) => {
        elsewhere.offLink()
        return finish(...args)
      })
      await run.startChain(PROJECT_ID)
      await run.until(() => launches().length === 1, 'ABC-1 launched elsewhere', { limitMs: 10 * 60_000 })
      await run.post('machines/enable', { project: PROJECT_ID, machine: own, enabled: true })
      await run.until(() => lane()?.current?.leaving?.chosen === true, 'the move begun', { limitMs: 10 * 60_000 })
      await run.pass(30_000)
      expect(lane()).toMatchObject({ paused: false, current: { task: 'ABC-1' } })
      expect(launches()).toHaveLength(1)

      await run.restart()
      await elsewhere.backOnLink()
      await run.until(isDone, 'ABC-1 done on the hub', { limitMs: 10 * 60_000 })
      const [first, second] = launches()
      expect(launches()).toHaveLength(2)
      expect([there(first!.cwd), there(second!.cwd)]).toEqual([true, false])
      expect(existsSync(first!.cwd)).toBe(false)
      expect(branches(elsewhere.checkout)).toEqual([])
      expect(moves()).toHaveLength(1)
      // The machine's own list of its tasks does not bring the task back to it.
      await run.pass(60_000)
      expect(run.service.machineLink.assignments.machineOf(PROJECT_ID, 'ABC-1')).not.toBe(machine)
    })

    it('stays with work in its folder, and leaves it to the person', async () => {
      run.board.add('ABC-1')
      run.agent.script('ABC-1', async ({ cwd }) => {
        await writeFile(join(cwd, 'half.txt'), 'half\n')
        return { changeMachine: { to: 'Elsewhere', why: 'the scanner is there' } }
      })
      await pooled()
      await run.startChain(PROJECT_ID)
      await run.until(() => lane()?.current?.stays !== undefined, 'the reason to stay', { limitMs: 10 * 60_000 })
      await run.pass(60_000)
      expect(lane()?.current).toMatchObject({ task: 'ABC-1', stays: { why: { code: 'chain.staysWork' } } })
      expect(launches()).toHaveLength(1)
      expect(existsSync(join(launches()[0]!.cwd, 'half.txt'))).toBe(true)
      expect(moves()).toEqual([])
    })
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

  it("hands a task's checkpoint over at once, its turn ended on a background command, while another task of the project lands behind the chain (BTN-1887)", async () => {
    const gate = join(run.dir, 'gate.txt')
    const script = join(run.dir, 'check.js')
    await writeFile(
      script,
      `const fs = require('fs')\nconst end = Date.now() + 300000\nconst wait = () => fs.existsSync(${JSON.stringify(gate)}) || Date.now() > end ? process.exit(0) : setTimeout(wait, 50)\nwait()\n`,
    )
    // The check runs only on a merge with a remote main that moved meanwhile.
    run.project.commands = { check: [nodeCommand(script)] }
    run.config.parallel = 3
    run.board.add('ABC-1')
    run.board.add('ABC-2')
    run.agent.script('ABC-1', async (turn) => {
      const other = join(run.dir, 'other')
      run.gitIn(run.dir, 'clone', '-q', '-c', 'core.autocrlf=false', run.remote, other)
      await writeFile(join(other, 'elsewhere.txt'), 'elsewhere\n')
      run.gitIn(other, 'add', 'elsewhere.txt')
      run.gitIn(other, '-c', 'user.name=John Doe', '-c', 'user.email=john@example.com', 'commit', '-q', '-m', 'Elsewhere')
      run.gitIn(other, 'push', '-q', 'origin', 'main')
      return commitAndMerge('one.txt')(turn)
    })
    const ready = new Gate()
    run.agent.script('ABC-2', parked(ready, async (turn) => {
      turn.background()
      return checkpoint('.temp/handoff.md', 'Half of it is done.\n')(turn)
    }), commitAndMerge('two.txt'))
    const { machine, own } = await pooled()
    run.service.configStore.saveWidth(PROJECT_ID, 2)
    await run.post('task/run', { task: 'ABC-1', machines: [own] })
    await run.post('task/run', { task: 'ABC-2', machines: [machine] })
    await run.startChain(PROJECT_ID)

    const underway = () => (run.service.dispatcher.landingFacts()[PROJECT_ID] ?? []).some((each) => each.task === 'ABC-1' && each.underway === true)
    await run.until(underway, 'the landing of ABC-1 behind the chain', { step: 5_000, limitMs: 10 * 60_000 })
    ready.open()
    // Each step of the clock waits up to 10 s of real time while the check runs: few and long steps.
    const launchesOf = (task: string) => launches().filter((call) => call.task === task)
    await run.until(() => launchesOf('ABC-2').length === 2, 'ABC-2 handed over by its checkpoint', { step: 5_000, limitMs: 30_000 })
    expect(underway()).toBe(true)
    expect(run.board.status('ABC-1')).not.toBe('Done')

    await writeFile(gate, 'go\n')
    await run.until(() => run.board.status('ABC-1') === 'Done' && run.board.status('ABC-2') === 'Done', 'both tasks done', { limitMs: 10 * 60_000 })
  })

  it("answers a hub session's tracker writes while the project's read asks a machine gone silent whether its task is merged, the read let go with the connection (BTN-1884)", async () => {
    run.config.parallel = 3
    run.project.tracker = 'builtin'
    // Cut off as by a pulled cable: the hub's stream stays open and nothing goes either way, so the hub takes the machine
    // for connected until its pulses are missed.
    let silent = false
    const join_: JoinOptions = {
      transport: (transport) => {
        const cut = <T>(post: () => Promise<T>): Promise<T> => (silent ? Promise.reject(new Error('the network is down')) : post())
        return {
          ...transport,
          open: (hello, sink) => {
            if (silent) return { close: () => {} }
            const stream = transport.open(hello, { opened: () => sink.opened(), bytes: () => (silent ? undefined : sink.bytes()), frame: (frame) => (silent ? undefined : sink.frame(frame)), closed: (refusal) => sink.closed(refusal) })
            return { close: () => (silent ? undefined : stream.close()) }
          },
          events: (post) => cut(() => transport.events(post)),
          snapshot: (post) => cut(() => transport.snapshot(post)),
        }
      },
    }
    const back = new Gate()
    const writes = new Gate()
    const dropped = new Gate()
    const said: { update?: string; comment?: string } = {}
    // The machine's task is held and not merged: every read of the project asks its machine about it.
    run.agent.script('ABC-1', parked(back, commitAndMerge('one.txt')))
    // A call the service answers on its own clock is parked, so that the steps of the clock do not wait for it.
    const call = async (turn: TurnContext, name: string, args: Record<string, unknown>): Promise<string> => {
      const answered = new Gate()
      let text = ''
      void turn.tool('tasks', name, args).then((each) => (text = each), (error: Error) => (text = error.message)).finally(answered.open)
      await turn.park(answered)
      return text
    }
    run.agent.script('ABC-2', async (turn) => {
      await turn.park(writes)
      said.update = await call(turn, 'task_update', { key: 'ABC-2', priority: 'high' })
      await turn.park(dropped)
      said.comment = await call(turn, 'task_comment', { key: 'ABC-2', text: 'Work done' })
      return commitAndMerge('two.txt')(turn)
    })
    const { machine, own } = await pooled(undefined, join_)
    run.service.configStore.saveWidth(PROJECT_ID, 2)
    for (const title of ['On the machine', 'On the hub']) await run.post('builtin/create', { project: PROJECT_ID, title })
    await run.post('task/run', { task: 'ABC-1', machines: [machine] })
    await run.post('task/run', { task: 'ABC-2', machines: [own] })
    await run.post('packages/server', { name: 'tasks', server: { type: 'http', url: 'http://127.0.0.1:4748/tasks' }, project: PROJECT_ID })
    await run.until(() => run.service.packages.unready(PROJECT_ID).length === 0, 'the tasks package installed')
    await run.startChain(PROJECT_ID)

    const launched = (task: string) => run.agent.calls.some((call) => call.kind === 'launch' && call.task === task)
    await run.until(() => launched('ABC-1') && launched('ABC-2'), 'both tasks launched')
    await run.until(() => run.service.dispatcher.held(PROJECT_ID).includes('ABC-1'), 'the hub holding the machine\'s task')
    silent = true
    // The write's own read of the project asks the machine whether ABC-1 is merged: the machine never answers, and the
    // write answers well before the hub misses the machine's pulses.
    writes.open()
    await run.until(() => said.update !== undefined, 'the task_update answered', { limitMs: 30_000 })
    expect(said.update).toBe('ABC-2: priority → high')
    await run.until(() => run.log.some((line) => line.includes(`link: machine ${machine} missed`)), "the hub closed the machine's connection", { limitMs: 2 * 60_000 })
    // The read stuck on the question is let go with the connection: the project's next read goes through.
    let read = false
    void run.service.refreshProject(PROJECT_ID).then(() => (read = true))
    await run.until(() => read, "the project's read with the machine off the link", { step: 100, limitMs: 10_000 })
    dropped.open()
    await run.until(() => said.comment !== undefined, 'the task_comment answered')
    expect(said.comment).toBe('ABC-2: comment added')
    const store = new BuiltinStore(run.service.db)
    expect((await store.comments({ project: PROJECT_ID, number: 2 })).map((each) => each.body)).toContain('Work done')

    silent = false
    back.open()
    const statusOf = async (number: number) => (await store.get({ project: PROJECT_ID, number }))?.status.name
    let done: Array<string | undefined> = []
    await run.until(() => {
      void Promise.all([statusOf(1), statusOf(2)]).then((each) => (done = each))
      return done.every((status) => status === 'Done') && done.length === 2
    }, 'both tasks done once the machine is back', { limitMs: 10 * 60_000 })
  })

  it("takes a comment a session on the machine elsewhere wrote while the hub was down once, and the machine is online again after the hub's restart (BTN-1912)", async () => {
    run.project.tracker = 'builtin'
    const write = new Gate()
    const merge = new Gate()
    const said: { comment?: string } = {}
    run.agent.script('ABC-1', async (turn) => {
      await turn.park(write)
      const answered = new Gate()
      void turn.tool('tasks', 'task_comment', { key: 'ABC-1', text: 'Written while the hub was down' }).then((text) => (said.comment = text), (error: Error) => (said.comment = error.message)).finally(answered.open)
      await turn.park(answered)
      await turn.park(merge)
      return commitAndMerge('one.txt')(turn)
    })
    const { machine } = await pooled()
    await run.post('builtin/create', { project: PROJECT_ID, title: 'On the machine' })
    await run.post('task/run', { task: 'ABC-1', machines: [machine] })
    await run.post('packages/server', { name: 'tasks', server: { type: 'http', url: 'http://127.0.0.1:4748/tasks' }, project: PROJECT_ID })
    await run.until(() => run.service.packages.unready(PROJECT_ID).length === 0, 'the tasks package installed')
    await run.startChain(PROJECT_ID)
    await run.until(() => run.service.dispatcher.held(PROJECT_ID).includes('ABC-1'), "the hub holding the machine's task", { limitMs: 10 * 60_000 })

    // The hub is down as `docker stop` takes it, and the session comments meanwhile: the machine keeps the write.
    const downAt = Date.now()
    await run.restart(async () => {
      elsewhere.offLink()
      write.open()
      await run.until(() => said.comment !== undefined, 'the comment kept on the machine', { step: 100, limitMs: 60_000 })
      vi.setSystemTime(downAt + 2 * 60_000)
    })
    expect(said.comment).toBe(KEPT_TEXT)
    await elsewhere.backOnLink()
    const store = new BuiltinStore(run.service.db)
    const comments = async () => (await store.comments({ project: PROJECT_ID, number: 1 })).filter((each) => each.body === 'Written while the hub was down')
    let taken = 0
    await run.until(() => {
      void comments().then((each) => (taken = each.length))
      return taken > 0 && run.service.machineLink.network.connected(machine)
    }, 'the kept comment taken and the machine online', { limitMs: 2 * 60_000 })
    await run.pass(60_000)
    expect(await comments()).toHaveLength(1)
    expect(run.service.machineLink.network.connected(machine)).toBe(true)
    expect(run.log.join('\n')).not.toContain('a proxy on the way holds it back')

    merge.open()
    await run.until(() => {
      void store.get({ project: PROJECT_ID, number: 1 }).then((task) => (taken = task?.status.name === 'Done' ? -1 : taken))
      return taken === -1
    }, 'the task done', { limitMs: 10 * 60_000 })
  })

  it('goes on keeping warm the cache of a session on the machine elsewhere through a restart of the machine (BTN-1886)', async () => {
    run.config.keepWarm = 1
    run.agent.warming = true
    run.board.add('ABC-1')
    run.agent.script('ABC-1', async (turn) => {
      turn.background()
      turn.cache('5m')
      return { say: 'Waiting for the build.' }
    })
    const { machine } = await pooled()
    await run.post('task/run', { task: 'ABC-1', machines: [machine] })
    await run.startChain(PROJECT_ID)
    await run.until(() => run.agent.sessionsOf('ABC-1')[0]?.status === 'shell', 'the turn ended on a background command', { limitMs: 10 * 60_000 })
    const [first] = launches()
    expect(there(first!.cwd)).toBe(true)

    await run.until(() => run.agent.warms.length === 1, 'the first keep-warm ping', { step: 5_000, limitMs: 6 * 60_000 })
    const [ping] = run.agent.warms
    let kept = 0
    await run.until(() => {
      void readWarmPings(run.service.db, undefined, machine).then((pings) => (kept = pings.length))
      return kept === 1
    }, 'the hub keeping the first ping', { step: 1_000 })
    // Down past the cache the turn wrote, as on 2026-11-29: unpinged, it would count as cold by now.
    await run.pass(90_000)
    await elsewhere.restart()
    // The new process takes the series from the pings the hub handed it, and the second ping goes before the cache the
    // first one warmed goes cold.
    await run.until(() => run.agent.warms.length === 2, 'the keep-warm ping after the restart', { step: 5_000, limitMs: 6 * 60_000 })
    expect(Date.parse(run.agent.warms[1]!.at)).toBeLessThan(Date.parse(ping!.at) + 5 * 60_000)
    expect(run.log.some((line) => line.includes(`1 pings of ${first!.sessionId} before the restart restored`))).toBe(true)
    expect(run.log.some((line) => line.includes('went cold'))).toBe(false)
  })
})
