import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { notice } from '../notice/notice.js'
import { Harness } from './service.fixture.js'
import { scaled } from '../../test/slow-runner.js'

// The first start after the page moved the state into Postgres, or failed to (BTN-2163): the event log tells it once,
// and the start itself goes on (BTN-2199).
describe('a start that moved the state database end to end', { timeout: scaled(60_000) }, () => {
  let run: Harness

  beforeEach(() => {
    run = new Harness()
  })

  afterEach(async () => {
    await run.stop()
  })

  const told = (code: string) => run.service.getState().eventLog.filter((entry) => entry.notice.code === code)

  it('starts after a move and tells it in the event log', async () => {
    run.moveOutcome = notice('storage.moved', { server: '127.0.0.1:5434/even_keel' })
    await run.start()

    expect(told('storage.moved')).toEqual([expect.objectContaining({ level: 'info' })])
  })

  it('starts after a failed move and tells it as an error', async () => {
    run.moveOutcome = notice('storage.moveFailed', { server: '127.0.0.1:5434/even_keel' })
    await run.start()

    expect(told('storage.moveFailed')).toEqual([expect.objectContaining({ level: 'error' })])
  })
})
