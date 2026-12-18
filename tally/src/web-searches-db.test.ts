import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import pg from 'pg'
import { expect, it } from 'vitest'
import { TallyDb } from './db.js'
import { openLocalTally } from './local.js'
import { rowsOf } from './machine-rows.js'
import { emptyBatch, type CallRow, type MessageRow } from './parse.js'

const message = (sessionId: string, messageId: string, model = 'claude-opus-5-5'): MessageRow => ({
  messageId, sessionId, agentId: null, account: 'global', project: 'example', projectDir: '/work/example', task: 'ABC-1', branch: null,
  entrypoint: 'cli', model, speed: null, effort: 'high', at: '2026-12-17T10:00:05Z',
  input: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output: 1_000_000, provider: 'anthropic',
})

const call = (sessionId: string, messageId: string, toolUseId: string): CallRow => ({
  toolUseId, sessionId, messageId, task: 'ABC-1', name: 'WebSearch', inputHash: 'h', brief: 'q', command: null, at: '2026-12-17T10:00:06Z',
})

const file = { path: '/own.jsonl', account: 'global', offset: 1, size: 1, mtime: '2026-12-17T10:00:00.000Z', ino: '1', head: '', headLen: 0 }

it('adds the web searches of a response\'s tool calls to its price, whichever row comes first', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tally-searches-'))
  const local = await openLocalTally(join(dir, 'db'), () => {})
  const db = await TallyDb.connect(local.settings)
  const client = new pg.Client(local.settings)
  try {
    await db.migrate()
    await db.syncPrices([
      { model: 'claude-opus-5-5', input: 5, output: 25, cacheRead: 0.5, cacheWrite5m: 6.25, cacheWrite1h: 10, longPrompt: null, webSearch: 0.01 },
      { model: 'free', input: 0, output: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0, longPrompt: null },
    ])

    // The response, its two searches and a plain response of the same session in one batch.
    const own = emptyBatch()
    for (const row of [message('s1', 'm1'), message('s1', 'm2'), message('s1', 'm3', 'free'), message('s1', 'm4', 'unknown')]) own.messages.set(row.messageId, row)
    for (const row of [call('s1', 'm1', 't1'), call('s1', 'm1', 't2'), call('s1', 'm3', 't3'), call('s1', 'm4', 't4')]) own.calls.set(row.toolUseId, row)
    for (const [toolUseId, searches] of [['t1', 1], ['t2', 2], ['t3', 1], ['t4', 1]] as const) own.webSearches.set(toolUseId, { toolUseId, searches })
    await db.write(own, file)
    await db.refreshStored()

    // A machine's response and call are stored and priced before the backfill brings their searches.
    const posted = emptyBatch()
    posted.messages.set('k1', message('s2', 'k1'))
    posted.calls.set('n1', call('s2', 'k1', 'n1'))
    await db.writeMachine('machine-1', rowsOf(posted))
    await db.refreshStored()
    const backfill = emptyBatch()
    backfill.webSearches.set('n1', { toolUseId: 'n1', searches: 1 })
    await db.writeMachine('machine-1', rowsOf(backfill))
    await db.refreshStored()
    // Searches before the call that ties them to an earlier response.
    const early = emptyBatch()
    early.messages.set('k2', message('s3', 'k2'))
    await db.write(early, file)
    await db.refreshStored()
    const searches = emptyBatch()
    searches.webSearches.set('n2', { toolUseId: 'n2', searches: 3 })
    await db.writeServiceRows(searches)
    await db.refreshStored()
    const tied = emptyBatch()
    tied.calls.set('n2', call('s3', 'k2', 'n2'))
    await db.write(tied, file)
    await db.refreshStored()

    await client.connect()
    const read = async (view: string) =>
      Object.fromEntries((await client.query(`select message_id, cost::float as cost, task from ${view}`)).rows.map((row) => [row.message_id, [row.cost, row.task]]))
    const expected = { m1: [25.03, 'ABC-1'], m2: [25, 'ABC-1'], m3: [0, 'ABC-1'], m4: [null, 'ABC-1'], k1: [25.01, 'ABC-1'], k2: [25.03, 'ABC-1'] }
    expect(await read('message_costs_stored')).toEqual(expected)
    expect(await read('message_costs')).toEqual(expected)
  } finally {
    await client.end().catch(() => {})
    await db.close()
    await local.close()
    rmSync(dir, { recursive: true, force: true })
  }
}, 60_000)
