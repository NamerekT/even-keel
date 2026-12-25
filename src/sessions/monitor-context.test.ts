import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AccountHome } from '../account/homes.js'
import type { SessionTail } from '../agent/contract.js'
import { SessionMonitor } from './monitor.js'
import { TranscriptFold } from './transcript.js'

let monitor: SessionMonitor | undefined
beforeEach(() => vi.useFakeTimers())
afterEach(async () => {
  await monitor?.stop()
  vi.useRealTimers()
})

const answer = (id: string, tokens: number) =>
  JSON.stringify({ type: 'assistant', timestamp: '2026-01-01T12:00:00.000Z', message: { id, model: 'claude-opus-5-5', content: [], usage: { input_tokens: tokens } } })
const BOUNDARY = JSON.stringify({ type: 'system', subtype: 'compact_boundary', timestamp: '2026-01-01T12:00:01.000Z', compactMetadata: { preTokens: 212_000, postTokens: 20_000 } })

/** A session whose transcript grows by `write` and is followed by a poll that never comes again in the test. */
async function rig(...lines: string[]) {
  const fold = new TranscriptFold()
  const pending = [...lines]
  let reads = 0
  let most = 0
  let failing = false
  const tail: SessionTail = {
    path: undefined,
    follow: () => {},
    read: async () => {
      if (failing) throw new Error('locked')
      most = Math.max(most, ++reads)
      const taken = [...pending]
      await Promise.resolve()
      for (const line of taken) fold.push(line)
      pending.splice(0, taken.length)
      reads--
    },
    summary: () => fold.summary(),
  }
  const home: AccountHome = { key: 'global', dir: '/account', global: true, agent: 'claude' }
  const onError = vi.fn()
  monitor = new SessionMonitor({
    homes: () => [home],
    agentOf: () => ({ sessions: async () => [{ sessionId: 's1', cwd: '/repo', kind: 'sdk', name: 'ABC-1', startedAt: Date.now(), resting: true, status: 'idle' }], tail: () => tail }),
    emailOf: () => null, apiKey: () => false, projectKeys: () => ['ABC'], intervalMs: 3_600_000,
    onAgents: () => {}, onChange: () => {}, onError,
  })
  monitor.start()
  await vi.advanceTimersByTimeAsync(10)
  return { monitor, onError, write: (line: string) => pending.push(line), fail: () => (failing = true), most: () => most }
}

it('reads what the transcript got since the last poll before it answers', async () => {
  const r = await rig(answer('m1', 35_000))
  r.write(answer('m2', 180_000))
  expect(await r.monitor.contextOf('s1')).toBe(180_000)
  expect(await r.monitor.contextOf('unknown')).toBeUndefined()
})

it('gives no context between a compaction and the next answer, though the page shows an estimate (EKR-206)', async () => {
  const r = await rig(answer('m1', 35_000), answer('m2', 211_000))
  r.write(BOUNDARY)
  expect(await r.monitor.contextOf('s1')).toBeUndefined()
  expect(r.monitor.views()[0]).toMatchObject({ contextTokens: 55_000 })
  r.write(answer('m3', 72_000))
  expect(await r.monitor.contextOf('s1')).toBe(72_000)
})

it('adds up what every request has read, across a compaction too (BTN-2436)', async () => {
  const r = await rig(answer('m1', 35_000), answer('m2', 211_000), BOUNDARY)
  r.write(answer('m3', 72_000))
  await r.monitor.contextOf('s1')
  expect(r.monitor.tokensOf('s1')).toMatchObject({ input: 318_000 })
  expect(r.monitor.tokensOf('unknown')).toBeUndefined()
})

it('never reads one transcript twice at once', async () => {
  const r = await rig(answer('m1', 35_000))
  r.write(answer('m2', 90_000))
  expect(await Promise.all([r.monitor.contextOf('s1'), r.monitor.contextOf('s1'), r.monitor.contextOf('s1')])).toEqual([90_000, 90_000, 90_000])
  expect(r.most()).toBe(1)
})

it('answers with what it knows when the read fails', async () => {
  const r = await rig(answer('m1', 35_000))
  r.fail()
  expect(await r.monitor.contextOf('s1')).toBe(35_000)
  expect(r.onError).toHaveBeenCalledOnce()
})
