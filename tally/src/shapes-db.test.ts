import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import pg from 'pg'
import { expect, it } from 'vitest'
import { TallyDb } from './db.js'
import { openLocalTally } from './local.js'
import { rowsOf } from './machine-rows.js'
import { emptyBatch } from './parse.js'
import { noteShape } from './shapes.js'

const tool = (name: string, description: string, extra: Record<string, unknown> = {}) => ({ name, description, input_schema: { type: 'object' }, ...extra })

const line = (sessionId: string, shapeHash: string, at: string, tools: object[]) => ({
  type: 'api-request-shape', sessionId, shapeHash, timestamp: at, version: '2.1.352',
  shape: { system: [{ type: 'text', text: 'x'.repeat(400) }, { type: 'text', text: `cwd of ${sessionId}` }], tools },
})

const bash = tool('Bash', 'b'.repeat(200))
const taskRead = tool('mcp__plugin_tasks_tasks__task_read', 't'.repeat(100))
const taskList = tool('mcp__plugin_tasks_tasks__tasks_list', 'l'.repeat(100), { defer_loading: true })
const ciRuns = tool('mcp__plugin_agent-bridge_ci__ci_runs', 'c'.repeat(100))

it("stores each block once across the hub's and a machine's shapes and weighs them by session and MCP server", async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tally-shapes-'))
  const local = await openLocalTally(join(dir, 'db'), () => {})
  const db = await TallyDb.connect(local.settings)
  const client = new pg.Client(local.settings)
  try {
    await db.migrate()
    const own = emptyBatch()
    noteShape(own, line('s1', 'h1', '2026-12-17T10:00:00.000Z', [bash, taskRead, taskList]))
    noteShape(own, line('s1', 'h1', '2026-12-17T11:00:00.000Z', [bash, taskRead, taskList]))
    await db.write(own, { path: '/own.jsonl', account: 'global', offset: 1, size: 1, mtime: '2026-12-17T10:00:00.000Z', ino: '1', head: '', headLen: 0 })
    const machine = emptyBatch()
    noteShape(machine, line('s2', 'h2', '2026-12-17T12:00:00.000Z', [bash, ciRuns]))
    await db.writeMachine('machine-1', rowsOf(machine))
    await db.writeMachine('machine-1', rowsOf(machine))

    await client.connect()
    // The long system text and Bash are shared, each session has its own environment block: 1 + 2 + 4 blocks.
    expect((await client.query('select count(*)::int as n from prompt_blocks')).rows).toEqual([{ n: 7 }])
    const parts = await client.query("select position, kind, name, mcp_server, deferred from prompt_shape_parts where shape_hash = 'h1' order by position")
    expect(parts.rows).toEqual([
      { position: 1, kind: 'system', name: null, mcp_server: null, deferred: false },
      { position: 2, kind: 'system', name: null, mcp_server: null, deferred: false },
      { position: 3, kind: 'tool', name: 'Bash', mcp_server: null, deferred: false },
      { position: 4, kind: 'tool', name: 'mcp__plugin_tasks_tasks__task_read', mcp_server: 'plugin_tasks_tasks', deferred: false },
      { position: 5, kind: 'tool', name: 'mcp__plugin_tasks_tasks__tasks_list', mcp_server: 'plugin_tasks_tasks', deferred: true },
    ])

    const tokens = (value: object) => Math.round(JSON.stringify(value).length / 4)
    const weights = await client.query(
      `select session_id, shape_hash, system_tokens::int, tool_tokens::int, mcp_tokens::int, tools::int, deferred_tools::int,
         to_char(first_seen at time zone 'UTC', 'HH24:MI') as first, to_char(last_seen at time zone 'UTC', 'HH24:MI') as last
       from session_prompt_weights order by session_id`,
    )
    expect(weights.rows).toEqual([
      { session_id: 's1', shape_hash: 'h1', system_tokens: 100 + Math.round('cwd of s1'.length / 4), tool_tokens: tokens(bash) + tokens(taskRead), mcp_tokens: tokens(taskRead), tools: 2, deferred_tools: 1, first: '10:00', last: '11:00' },
      { session_id: 's2', shape_hash: 'h2', system_tokens: 100 + Math.round('cwd of s2'.length / 4), tool_tokens: tokens(bash) + tokens(ciRuns), mcp_tokens: tokens(ciRuns), tools: 2, deferred_tools: 0, first: '12:00', last: '12:00' },
    ])
    const servers = await client.query('select session_id, mcp_server, tools::int, deferred_tools::int, tokens::int from session_mcp_weights order by session_id')
    expect(servers.rows).toEqual([
      { session_id: 's1', mcp_server: 'plugin_tasks_tasks', tools: 1, deferred_tools: 1, tokens: tokens(taskRead) },
      { session_id: 's2', mcp_server: 'plugin_agent-bridge_ci', tools: 1, deferred_tools: 0, tokens: tokens(ciRuns) },
    ])
  } finally {
    await client.end().catch(() => {})
    await db.close()
    await local.close()
    rmSync(dir, { recursive: true, force: true })
  }
}, 60_000)
