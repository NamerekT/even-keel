import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { commitAndMerge } from './agent.fixture.js'
import { Harness, PROJECT_ID } from './service.fixture.js'
import { scaled } from '../../test/slow-runner.js'

describe('a stop block in the chain end to end (BTN-980)', { timeout: scaled(60_000) }, () => {
  let run: Harness

  beforeEach(() => {
    run = new Harness()
  })

  afterEach(async () => {
    await run.stop()
  })

  const launched = () => run.agent.calls.filter((call) => call.kind === 'launch').map((call) => call.task)
  const stops = () => run.service.dispatcher.state.stops[PROJECT_ID] ?? []
  const idle = () => run.service.dispatcher.state.active.length === 0

  it('holds the chain at a timed stop through a restart and starts it again by itself', async () => {
    for (const id of ['ABC-1', 'ABC-2']) {
      run.board.add(id)
      run.agent.script(id, commitAndMerge(`${id}.txt`))
    }
    await run.start()
    await run.post('chain/stop/add', { project: PROJECT_ID, before: 'ABC-2', milestone: null, until: '2026-10-01T09:15:00.000Z' })
    await run.startChain(PROJECT_ID)
    await run.until(() => run.board.status('ABC-1') === 'Done' && idle(), 'the chain at its stop')
    expect(stops()).toEqual([expect.objectContaining({ before: 'ABC-2', reached: expect.any(String) })])

    await run.restart()
    expect(stops()).toEqual([expect.objectContaining({ before: 'ABC-2', reached: expect.any(String) })])
    expect(launched()).toEqual(['ABC-1'])

    await run.until(() => run.board.status('ABC-2') === 'Done', 'ABC-2 done after the time of the stop', { step: 5_000, limitMs: 20 * 60_000 })
    expect(launched()).toEqual(['ABC-1', 'ABC-2'])
    expect(stops()).toEqual([])
  })

  it('stops at a plain stop, which is gone then, and goes on with Start', async () => {
    for (const id of ['ABC-1', 'ABC-2']) {
      run.board.add(id)
      run.agent.script(id, commitAndMerge(`${id}.txt`))
    }
    await run.start()
    await run.post('chain/stop/add', { project: PROJECT_ID, before: 'ABC-2', milestone: null })
    await run.startChain(PROJECT_ID)
    await run.until(() => run.board.status('ABC-1') === 'Done' && idle(), 'the chain stopped')
    expect(stops()).toEqual([])
    expect(launched()).toEqual(['ABC-1'])

    await run.startChain(PROJECT_ID)
    await run.until(() => run.board.status('ABC-2') === 'Done', 'ABC-2 done')
  })
})
