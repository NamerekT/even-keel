import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DispatcherDeps } from '../chain/model.js'
import { commitAndMerge } from './agent.fixture.js'
import { Harness, PROJECT_ID } from './service.fixture.js'
import { scaled } from '../../test/slow-runner.js'
import { MERGE_CHECK_MS } from '../sessions/merging.js'
import { rowWatch } from './row-watch.fixture.js'

describe('a merged task between its turn and its close end to end (BTN-1834)', { timeout: scaled(120_000) }, () => {
  let run: Harness

  beforeEach(() => {
    run = new Harness()
    run.forge = true
    run.board.add('ABC-1')
  })

  afterEach(async () => {
    await run.stop()
  })

  const chain = () => run.service.dispatcher.state.active.find((each) => each.project === PROJECT_ID)

  it('never shows the row waiting from the turn end through the landing and the push to the close', async () => {
    run.agent.script('ABC-1', commitAndMerge('one.txt'))
    await run.start()
    // The turn's end, the landing and the close may all fall into one step of the clock under load, so no step sees the
    // ended turn: the landing waits until a step has seen it.
    const { machine } = (run.service.dispatcher as unknown as { deps: DispatcherDeps }).deps
    const land = machine.land!.bind(machine)
    let seen = (): void => {}
    const looked = new Promise<void>((resolve) => (seen = resolve))
    vi.spyOn(machine, 'land').mockImplementation(async (project, task, commit) => (await looked, land(project, task, commit)))
    await run.startChain(PROJECT_ID)
    const watch = rowWatch(run, 'ABC-1')

    const look = (): void => (watch.look(), watch.seen.length > 0 ? seen() : undefined)
    await run.until(() => (look(), run.board.status('ABC-1') === 'Done'), 'ABC-1 done', { step: 250 })
    expect(watch.seen.length).toBeGreaterThan(0)
    expect(watch.seen).not.toContain('waiting')
    expect(run.gitIn(run.remote, 'log', '--format=%s', 'main').split('\n')).toContain('[ABC-1] Work')
  })

  it('never shows the row waiting across a restart of the hub between the turn end and the close', async () => {
    run.agent.script('ABC-1', commitAndMerge('one.txt'))
    await run.start()
    await run.startChain(PROJECT_ID)
    const watch = rowWatch(run, 'ABC-1')

    await run.until(() => (watch.look(), watch.session()?.lamp === 'waiting'), 'ABC-1 ended its turn', { step: 250 })
    await run.restart()
    await run.until(() => (watch.look(), run.board.status('ABC-1') === 'Done'), 'ABC-1 done after the restart', { step: 250 })
    expect(watch.seen.length).toBeGreaterThan(0)
    expect(watch.seen).not.toContain('waiting')
  })

  it('shows the row waiting once the check finds a turn without a merge, well before the check would be overdue', async () => {
    run.agent.script('ABC-1', async ({ task }) => ({ say: `${task}: which way?` }))
    await run.start()
    await run.startChain(PROJECT_ID)
    const watch = rowWatch(run, 'ABC-1')

    await run.until(() => watch.session()?.lamp === 'waiting', 'ABC-1 ended its turn', { step: 250 })
    const ended = Date.now()
    await run.until(() => watch.row()?.lamp === 'waiting', 'the row waiting for an answer', { step: 250 })
    expect(Date.now() - ended).toBeLessThan(MERGE_CHECK_MS / 2)
    expect(chain()?.current?.merge).toMatchObject({ state: 'unmerged', session: watch.session()?.sessionId })
    expect(run.board.status('ABC-1')).not.toBe('Done')
  })

  it('shows the row waiting once a check that cannot get an answer is overdue', async () => {
    run.agent.script('ABC-1', async ({ task }) => ({ say: `${task}: which way?` }))
    await run.start()
    const { machine } = (run.service.dispatcher as unknown as { deps: DispatcherDeps }).deps
    const merged = machine.merged.bind(machine)
    vi.spyOn(machine, 'merged').mockImplementation((project, task, local) => (local === true ? Promise.reject(new Error('git: fatal')) : merged(project, task, local)))
    await run.startChain(PROJECT_ID)
    const watch = rowWatch(run, 'ABC-1')

    await run.until(() => watch.session()?.lamp === 'waiting', 'ABC-1 ended its turn', { step: 250 })
    const ended = Date.now()
    await run.until(() => watch.row()?.lamp === 'waiting', 'the row waiting for an answer', { step: 1_000 })
    expect(Date.now() - ended).toBeGreaterThan(MERGE_CHECK_MS / 2)
    expect(Date.now() - ended).toBeLessThan(MERGE_CHECK_MS + 30_000)
    expect(chain()?.current?.merge).toBeUndefined()
  })
})
