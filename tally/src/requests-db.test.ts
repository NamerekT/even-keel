import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import pg from 'pg'
import { expect, it } from 'vitest'
import { TallyDb } from './db.js'
import { openLocalTally } from './local.js'
import { rowsOf } from './machine-rows.js'
import { emptyBatch, type MessageRow } from './parse.js'
import { noteRequest } from './requests.js'

const request = (sessionId: string, id: string, at: string, thread: Record<string, unknown> = { type: 'create' }, base?: string) => ({
  type: 'api-request', sessionId, id, timestamp: at, version: '2.1.352', querySource: 'repl_main_thread', shapeHash: 'h1',
  params: { model: 'claude-opus-5-5', betas: ['claude-code-20250219'], max_tokens: 128000, thinking: { type: 'adaptive' }, output_config: { effort: 'high' } },
  thread, base,
  cacheControl: [{ path: ['system', 1], value: { type: 'ephemeral', ttl: '1h' } }],
})

const message = (sessionId: string, messageId: string, at: string, agentId: string | null = null): MessageRow => ({
  messageId, sessionId, agentId, account: 'global', project: 'example', projectDir: '/work/example', task: null, branch: null,
  entrypoint: 'cli', model: 'claude-opus-5-5', speed: null, effort: 'high', at,
  input: 10, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output: 5, provider: 'anthropic',
})

it("links each request to its response by the thread, else by time, across the hub's and a machine's rows", async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tally-requests-'))
  const local = await openLocalTally(join(dir, 'db'), () => {})
  const db = await TallyDb.connect(local.settings)
  const client = new pg.Client(local.settings)
  try {
    await db.migrate()
    const own = emptyBatch()
    // r2's response is written after r3, as the CLI sometimes does: the thread still names it.
    noteRequest(own, request('s1', 'r1', '2026-12-17T10:00:00.000Z'))
    noteRequest(own, request('s1', 'r2', '2026-12-17T10:00:10.000Z', { type: 'continue', previous_message_id: 'm1' }, 'r1'))
    noteRequest(own, request('s1', 'r3', '2026-12-17T10:00:20.000Z', { type: 'continue', previous_message_id: 'm2' }, 'r2'))
    // r4 opens a new thread, so nothing names r3's response; r4 is the session's last request.
    noteRequest(own, request('s1', 'r4', '2026-12-17T10:00:40.000Z'))
    for (const row of [
      message('s1', 'm1', '2026-12-17T10:00:02.000Z'),
      message('s1', 'm2', '2026-12-17T10:00:12.000Z'),
      message('s1', 'sub', '2026-12-17T10:00:21.000Z', 'agent-1'),
      message('s1', 'm3', '2026-12-17T10:00:25.000Z'),
      message('s1', 'm4', '2026-12-17T10:00:41.000Z'),
    ]) own.messages.set(row.messageId, row)
    await db.write(own, { path: '/own.jsonl', account: 'global', offset: 1, size: 1, mtime: '2026-12-17T10:00:00.000Z', ino: '1', head: '', headLen: 0 })

    const machine = emptyBatch()
    noteRequest(machine, request('s2', 'q1', '2026-12-17T11:00:00.000Z'))
    noteRequest(machine, request('s2', 'q2', '2026-12-17T11:00:05.000Z'))
    machine.messages.set('n2', message('s2', 'n2', '2026-12-17T11:00:06.000Z'))
    await db.writeMachine('machine-1', rowsOf(machine))
    await db.writeMachine('machine-1', rowsOf(machine))

    await client.connect()
    const links = await client.query('select request_id, message_id, linked_by from request_messages order by at')
    expect(links.rows).toEqual([
      { request_id: 'r1', message_id: 'm1', linked_by: 'thread' },
      { request_id: 'r2', message_id: 'm2', linked_by: 'thread' },
      { request_id: 'r3', message_id: 'm3', linked_by: 'time' },
      { request_id: 'r4', message_id: 'm4', linked_by: 'time' },
      // q1 failed: no response before the next request, and q2's response is not taken for it.
      { request_id: 'q1', message_id: null, linked_by: null },
      { request_id: 'q2', message_id: 'n2', linked_by: 'time' },
    ])
    const row = await client.query(
      `select r.model, r.max_tokens, r.thinking, r.effort, r.cache_places, cardinality(r.cache_places) as marks, b.betas
       from api_requests r join request_betas b on b.hash = r.betas_hash where r.id = 'r1'`,
    )
    expect(row.rows).toEqual([{
      model: 'claude-opus-5-5', max_tokens: 128000, thinking: 'adaptive', effort: 'high', cache_places: ['system.1:1h'], marks: 1,
      betas: ['claude-code-20250219'],
    }])
    expect((await client.query('select count(*)::int as n from request_betas')).rows).toEqual([{ n: 1 }])
  } finally {
    await client.end().catch(() => {})
    await db.close()
    await local.close()
    rmSync(dir, { recursive: true, force: true })
  }
}, 60_000)
