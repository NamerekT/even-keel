import { describe, expect, it } from 'vitest'
import { notice } from '../notice/notice.js'
import { setup } from './dispatcher.fixture.js'
import { afterDone, failedRun, fakeMain } from './maincheck.fixture.js'
import { LATE_MS } from './maincheck.js'
import type { RunnerRetry } from './model.js'
import { RUNNER_ATTEMPTS, RUNNER_WINDOW_MS } from './runnerretry.js'

const notTaken = { state: 'unavailable' as const, reasons: [notice('ci.notTaken', { ci: 'GitHub Actions', commit: 'bbbbbbb' })] }
const red = { state: 'red' as const, failed: [{ kind: 'github' as const, run: failedRun }] }
const PUSHED = Date.parse('2026-09-26T12:00:00Z')

const retry = (over: Partial<RunnerRetry> = {}): RunnerRetry => ({
  commit: 'bbbbbbbbbb',
  ended: '2026-09-26T12:00:00.000Z',
  next: '2026-09-26T12:15:00.000Z',
  attempts: 3,
  at: '2026-09-26T12:00:00.000Z',
  ...over,
})

/** A push no runner took, left unchecked and watched late. */
async function unchecked(rerunFailed = true) {
  const t = await afterDone()
  t.ci.rerunFailed = rerunFailed
  t.ci.verdict = notTaken
  const check = async () => {
    t.dispatcher.check()
    await t.dispatcher.idle()
  }
  await check()
  const gate = t.dispatcher.state.ci.ABC!
  const at = (ms: number) => (t.clock.now = new Date(PUSHED + ms))
  return { ...t, gate, check, at }
}

describe('the late watch of a push no runner took', () => {
  it('is kept in the state, so a restart of the service does not lose it', async () => {
    const t = await unchecked()
    expect(t.gate.late).toMatchObject({ push: { commit: 'bbbbbbbbbb', tasks: ['ABC-1'] } })
    const { ci, deps } = fakeMain()
    const again = setup({ main: deps, state: structuredClone(t.dispatcher.state) })
    ci.verdict = { state: 'green' }
    again.dispatcher.check()
    await again.dispatcher.idle()
    expect(again.dispatcher.state.ci.ABC).toEqual({ green: 'bbbbbbbbbb' })
  })

  it('lasts past LATE_MS while its run is still to be rerun', async () => {
    const t = await unchecked()
    t.gate.retries = { run: retry() }
    t.at(3 * LATE_MS)
    await t.check()
    expect(t.gate.late?.push.commit).toBe('bbbbbbbbbb')

    t.ci.verdict = { state: 'green' }
    await t.check()
    expect(t.gate.green).toBe('bbbbbbbbbb')
    expect(t.gate.late).toBeUndefined()
  })

  it('files the fix of a late red after its one rerun, as any red main', async () => {
    const t = await unchecked()
    t.gate.retries = { run: retry() }
    t.at(3 * LATE_MS)
    t.ci.verdict = red
    await t.check()
    expect(t.ci.reruns).toHaveLength(1)
    expect(t.ci.created).toEqual([])
    expect(t.gate.late).toBeDefined()

    t.ci.verdict = { state: 'red', failed: [{ kind: 'github', run: { ...failedRun, stoppedAt: '2026-09-26T15:20:00Z' } }] }
    await t.check()
    expect(t.ci.created).toHaveLength(1)
    expect(t.ci.reports[0]?.failure).toMatchObject({ reran: true })
  })

  it('lasts LATE_MS past the last rerun, then is given up', async () => {
    const t = await unchecked()
    t.gate.retries = { run: retry({ attempts: RUNNER_ATTEMPTS, at: new Date(PUSHED + 5 * LATE_MS).toISOString() }) }
    t.at(6 * LATE_MS - 1)
    await t.check()
    expect(t.gate.late).toBeDefined()
    expect(t.dispatcher.main!.view('ABC').late?.until).toBe(new Date(PUSHED + 6 * LATE_MS).toISOString())
    t.at(6 * LATE_MS)
    await t.check()
    expect(t.gate.late).toBeUndefined()
  })

  it('is given up at last though a rerun still waits', async () => {
    const t = await unchecked()
    t.gate.retries = { run: retry() }
    t.at(RUNNER_WINDOW_MS + LATE_MS)
    await t.check()
    expect(t.gate.late).toBeUndefined()
  })

  it('waits for no rerun with the setting off', async () => {
    const t = await unchecked(false)
    t.gate.retries = { run: retry() }
    t.at(LATE_MS)
    await t.check()
    expect(t.gate.late).toBeUndefined()
  })
})
