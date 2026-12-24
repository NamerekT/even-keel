import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import pg from 'pg'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TallyDb } from '../../tally/src/db.js'
import { openLocalTally } from '../../tally/src/local.js'
import { SharesRefresh } from './shares-refresh.js'

const PAUSE = 5 * 60_000

/** A refresh of fake time: each one takes `takes` ms and is counted. */
function scripted(takes: number) {
  const starts: number[] = []
  const refresh = new SharesRefresh({
    writer: async () => null,
    log: () => {},
    now: () => Date.now(),
    once: async () => {
      starts.push(Date.now())
      await new Promise((resolve) => setTimeout(resolve, takes))
    },
  })
  return { refresh, starts }
}

beforeEach(() => {
  vi.useFakeTimers({ now: 0 })
})

afterEach(() => {
  vi.useRealTimers()
})

it('starts at once the first time, and the run and posts within the pause give one refresh at its end', async () => {
  const { refresh, starts } = scripted(1_000)
  refresh.soon()
  expect(starts).toEqual([0])
  await vi.advanceTimersByTimeAsync(1_000)
  // Ended at 1 s: a run at 10 s and posts at 20 s and 4 min wait for 5 min 1 s together.
  await vi.advanceTimersByTimeAsync(9_000)
  refresh.soon()
  await vi.advanceTimersByTimeAsync(10_000)
  refresh.soon()
  refresh.soon()
  await vi.advanceTimersByTimeAsync(4 * 60_000 - 20_000)
  refresh.soon()
  expect(starts).toEqual([0])
  await vi.advanceTimersByTimeAsync(PAUSE)
  expect(starts).toEqual([0, 1_000 + PAUSE])
})

it('runs a call that came during a refresh once more after it, also after the pause', async () => {
  const { refresh, starts } = scripted(2_000)
  refresh.soon()
  await vi.advanceTimersByTimeAsync(500)
  refresh.soon()
  refresh.soon()
  await vi.advanceTimersByTimeAsync(1_500)
  expect(starts).toEqual([0])
  await vi.advanceTimersByTimeAsync(PAUSE)
  expect(starts).toEqual([0, 2_000 + PAUSE])
  // Nothing asked since: no third one.
  await vi.advanceTimersByTimeAsync(3 * PAUSE)
  expect(starts).toEqual([0, 2_000 + PAUSE])
})

it('starts at once when the last refresh ended a pause ago or more', async () => {
  const { refresh, starts } = scripted(1_000)
  refresh.soon()
  await vi.advanceTimersByTimeAsync(1_000 + PAUSE)
  refresh.soon()
  expect(starts).toEqual([0, 1_000 + PAUSE])
})

it('refreshes the stored shares of the hub’s database and logs what it did', async () => {
  vi.useRealTimers()
  const dir = mkdtempSync(join(tmpdir(), 'tally-shares-'))
  const local = await openLocalTally(join(dir, 'db'), () => {})
  const lines: string[] = []
  let links: Record<string, string> = {}
  const refresh = new SharesRefresh({ writer: async () => local.settings, log: (line) => lines.push(line), pauseMs: 0, accounts: () => ({ links, apart: [], hub: ['a'], groups: [] }) })
  const client = new pg.Client(local.settings)
  try {
    const db = await TallyDb.connect(local.settings)
    await db.migrate()
    await db.close()
    await client.connect()
    await client.query(`insert into model_prices (model, input, output, cache_read, cache_write_5m, cache_write_1h) values ('priced', 1, 1, 1, 1, 1)`)
    await client.query(
      `insert into limit_snapshots (account, span, observed_at, used_percentage, resets_at, source) values
        ('a', '7d', '2026-11-17T10:00:00Z', 1, '2026-11-20T10:00:00Z', 'statusline'),
        ('a', '7d', '2026-11-17T11:00:00Z', 3, '2026-11-20T10:00:00Z', 'statusline')`,
    )
    await client.query(
      `insert into messages (message_id, session_id, account, at, model, input, cache_write_5m, cache_write_1h, cache_read, output)
       values ('m1', 's1', 'a', '2026-11-17T10:30:00Z', 'priced', 1000000, 0, 0, 0, 0),
        ('m2', 's2', 'a@machine-1', '2026-11-17T10:40:00Z', 'priced', 3000000, 0, 0, 0, 0)`,
    )
    refresh.soon()
    await refresh.settled()
    const stored = async () => (await client.query<{ message_id: string; share: number }>('select message_id, share from limit_shares_stored order by message_id')).rows
    expect(await stored()).toEqual([{ message_id: 'm1', share: 2 }])
    expect(lines).toEqual([expect.stringMatching(/^tally: stored all prices again \(2 rows\), limit shares of 1 intervals in [\d.]+ s$/)])
    // The machine's folder turned out to be of the hub's subscription (BTN-2415).
    links = { 'a@machine-1': 'a' }
    refresh.soon()
    await refresh.settled()
    expect(await stored()).toEqual([{ message_id: 'm1', share: 0.5 }, { message_id: 'm2', share: 1.5 }])
  } finally {
    await client.end().catch(() => {})
    await local.close()
    rmSync(dir, { recursive: true, force: true })
  }
}, 60_000)
