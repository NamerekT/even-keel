import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { formsOf } from '../config-form.js'
import type { Notice } from '../notice/notice.js'
import { commitAndMerge } from './agent.fixture.js'
import { Elsewhere } from './elsewhere.fixture.js'
import { ACCOUNT, Harness, PROJECT_ID, SPARE_ACCOUNT } from './service.fixture.js'
import { scaled } from '../../test/slow-runner.js'

/** The machine's and the project-on-machine's levels of a launch, over a real link (BTN-2106). */
describe('the launch levels of a machine elsewhere', { timeout: scaled(180_000) }, () => {
  let run: Harness
  let elsewhere: Elsewhere

  beforeEach(() => {
    run = new Harness()
    run.forge = true
    run.spare = true
    elsewhere = new Elsewhere(run)
  })

  afterEach(async () => {
    await elsewhere.stop()
    await run.stop()
  })

  const launches = () => run.agent.calls.filter((call) => call.kind === 'launch')
  const state = () => run.service.getState()
  const chain = () => run.service.dispatcher.state.active.find((each) => each.project === PROJECT_ID)

  /** The machine connected with a clone and the project's only one, the profiles `names` saved, each with a model of its own. */
  async function connectedOnly(...names: string[]): Promise<string> {
    await run.start(() => elsewhere.prepare())
    for (const name of names) run.service.configStore.saveLaunchProfile({ id: name, name, provider: 'claude', model: `model-${name}`, effort: null, window: null, prompt: null })
    const machine = await elsewhere.join()
    await run.post('machines/connect', { project: PROJECT_ID, machine, clone: true })
    await run.until(() => state().jobs?.find((job) => job.kind === 'machine' && job.project === PROJECT_ID)?.done === true, 'the machine connected', { step: 500 })
    const { machines } = await run.answer<{ machines: { id: string; own: boolean }[] }>('machines/pool', { project: PROJECT_ID })
    await run.post('machines/enable', { project: PROJECT_ID, machine: machines.find((row) => row.own)!.id, enabled: false })
    return machine
  }

  const saveHub = (profile: string) => {
    const { shared } = formsOf(run.service.configStore.current)
    run.service.configStore.saveShared({ ...shared, profile }, shared)
  }
  const saveProject = (profile: string) => {
    const form = formsOf(run.service.configStore.current).projects[PROJECT_ID]!
    run.service.configStore.saveProject(PROJECT_ID, { ...form, profile }, form)
  }

  it('runs each task there on the profile of the nearest level: hub, machine, project, project on the machine, task', async () => {
    const machine = await connectedOnly('hub', 'machine', 'project', 'here', 'task')
    const levels: [string, (task: string) => unknown][] = [
      ['hub', () => saveHub('hub')],
      ['machine', () => run.post('machines/run', { machine, profile: 'machine', account: null })],
      ['project', () => saveProject('project')],
      ['here', () => run.post('machines/run', { machine, project: PROJECT_ID, profile: 'here', account: null })],
      ['task', (task) => run.post('task/run', { task, profile: 'task' })],
    ]
    for (const [index, [name, save]] of levels.entries()) {
      const task = `ABC-${index + 1}`
      run.agent.script(task, commitAndMerge(`${task}.txt`))
      run.board.add(task)
      await save(task)
      await run.startChain(PROJECT_ID)
      await run.until(() => run.board.status(task) === 'Done' && chain() === undefined, `${task} done, the chain over`, { limitMs: 10 * 60_000 })
    }
    expect(launches().map((call) => [call.task, call.model, call.account])).toEqual(levels.map(([name], index) => [`ABC-${index + 1}`, `model-${name}`, ACCOUNT]))
    expect(launches().every((call) => call.cwd.startsWith(elsewhere.checkout))).toBe(true)
  })

  it.each<{ what: string; level: { profile: string | null; account: { provider: string; key: string } | null }; code: Notice['code']; waits: boolean }>([
    { what: 'an account it has no folder of', level: { profile: null, account: { provider: 'claude', key: SPARE_ACCOUNT } }, code: 'machines.accountAbsent', waits: false },
    { what: "a profile of another agent than the project's account", level: { profile: 'sol', account: null }, code: 'machines.profileAgent', waits: true },
    // `waits`: Start goes in paused and the chain goes on by itself; else Start is refused (`SELF_CLEARING`).
  ])('takes no task on $what, the reason in its row, and takes it once the level is cleared', async ({ level, code, waits }) => {
    run.board.add('ABC-1')
    run.agent.script('ABC-1', commitAndMerge('ABC-1.txt'))
    const machine = await connectedOnly()
    run.service.configStore.saveLaunchProfile({ id: 'sol', name: 'Sol', provider: 'codex', model: 'gpt-example', effort: null, window: null, prompt: null })
    await run.post('machines/run', { machine, project: PROJECT_ID, ...level })
    const block = () => state().runBlocks?.[machine]?.[PROJECT_ID]
    await run.until(() => block() !== undefined, "the reason in the machine's row")
    expect(block()).toMatchObject({ code, params: { machine, name: 'Elsewhere' } })
    if (waits) {
      await run.startChain(PROJECT_ID)
      expect(chain()).toMatchObject({ paused: true, error: { code, params: { machine, name: 'Elsewhere' } } })
    } else {
      expect(await run.refused('chain/start', { project: PROJECT_ID })).toMatchObject({ code, params: { machine, name: 'Elsewhere' } })
    }
    expect(launches()).toEqual([])

    await run.post('machines/run', { machine, project: PROJECT_ID, profile: null, account: null })
    await run.until(() => block() === undefined, 'the reason gone')
    if (!waits) await run.startChain(PROJECT_ID)
    await run.until(() => run.board.status('ABC-1') === 'Done', 'ABC-1 done', { limitMs: 10 * 60_000 })
    expect(launches().map((call) => [call.task, call.account])).toEqual([['ABC-1', ACCOUNT]])
  })

  it.each<{ what: string; pin: 'hub' | 'none'; resume: boolean }>([
    { what: 'a pin moved to the hub', pin: 'hub', resume: false },
    { what: 'the pin cleared', pin: 'none', resume: false },
    { what: 'a pin moved to the hub, resumed at once', pin: 'hub', resume: true },
  ])('lets go of a task it refused to start: $what, the hub runs it (BTN-2120)', async ({ pin, resume }) => {
    for (const task of ['ABC-1', 'ABC-2']) {
      run.board.add(task)
      run.agent.script(task, commitAndMerge(`${task}.txt`))
    }
    const machine = await connectedOnly()
    const { machines } = await run.answer<{ machines: { id: string; own: boolean }[] }>('machines/pool', { project: PROJECT_ID })
    const own = machines.find((row) => row.own)!.id
    await run.post('machines/enable', { project: PROJECT_ID, machine: own, enabled: true })
    await run.post('machines/run', { machine, profile: null, account: { provider: 'claude', key: SPARE_ACCOUNT } })
    await run.post('task/run', { task: 'ABC-1', machines: [own] })
    await run.post('task/run', { task: 'ABC-2', machines: [machine] })
    await run.startChain(PROJECT_ID)
    await run.until(() => chain()?.paused === true, 'the lane on the machine paused', { limitMs: 10 * 60_000 })
    expect(chain()).toMatchObject({ machine, current: null, error: { code: 'machines.accountAbsent', params: { machine, name: 'Elsewhere' } } })
    expect(run.board.status('ABC-1')).toBe('Done')

    await run.post('task/run', { task: 'ABC-2', machines: pin === 'hub' ? [own] : [] })
    if (resume) await run.post('chain/resume', { project: PROJECT_ID })
    await run.until(() => run.board.status('ABC-2') === 'Done', 'ABC-2 done on the hub', { limitMs: 10 * 60_000 })
    expect(launches().map((call) => [call.task, call.cwd.startsWith(elsewhere.checkout)])).toEqual([['ABC-1', false], ['ABC-2', false]])
    expect(run.log.join('\n')).toContain(`chain: ABC-2 leaves machine ${machine}: it never launched there and the machine may not run it`)
  })
})
