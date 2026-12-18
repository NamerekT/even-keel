import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import pg from 'pg'
import { expect, it } from 'vitest'
import { noteCostState } from './cost-state.js'
import { TallyDb } from './db.js'
import { openLocalTally } from './local.js'
import { rowsOf } from './machine-rows.js'
import { emptyBatch, type MessageRow } from './parse.js'

const state = (sessionId: string, cost: number, duration: number, lines: number, models: Record<string, number>) => ({
  type: 'cost-state', sessionId, totalCostUSD: cost, totalAPIDuration: 5000, totalAPIDurationWithoutRetries: 4200,
  totalToolDuration: 1500, totalDuration: duration, totalLinesAdded: lines, totalLinesRemoved: 2, startTime: Date.parse('2026-12-17T10:00:00Z'),
  modelUsage: Object.fromEntries(Object.entries(models).map(([model, modelCost]) => [model, { inputTokens: 5, outputTokens: 2_000_000, costUSD: modelCost }])),
  hasUnknownModelCost: false,
})

const message = (sessionId: string, messageId: string, at: string, task: string, agentId: string | null = null): MessageRow => ({
  messageId, sessionId, agentId, account: 'global', project: 'example', projectDir: '/work/example', task, branch: null,
  entrypoint: 'cli', model: 'claude-opus-5-5', speed: null, effort: 'high', at,
  input: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output: 1_000_000, provider: 'anthropic',
})

it('keeps each session\'s largest totals from the hub and a machine, and sets them beside Tally\'s prices', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tally-costs-'))
  const local = await openLocalTally(join(dir, 'db'), () => {})
  const db = await TallyDb.connect(local.settings)
  const client = new pg.Client(local.settings)
  try {
    await db.migrate()
    await db.syncPrices([{ model: 'claude-opus-5-5', input: 5, output: 25, cacheRead: 0.5, cacheWrite5m: 6.25, cacheWrite1h: 10, longPrompt: null }])

    const own = emptyBatch()
    noteCostState(own, state('s1', 1.5, 60_000, 30, { 'claude-opus-5-5': 1.4, 'claude-haiku-5-5': 0.1 }))
    // A subagent's response counts in the CLI's totals as in Tally's.
    for (const row of [message('s1', 'm1', '2026-12-17T10:00:05Z', 'ABC-1'), message('s1', 'm2', '2026-12-17T10:00:09Z', 'ABC-1', 'agent-1')]) {
      own.messages.set(row.messageId, row)
    }
    await db.write(own, { path: '/own.jsonl', account: 'global', offset: 1, size: 1, mtime: '2026-12-17T10:00:00.000Z', ino: '1', head: '', headLen: 0 })
    // An earlier, smaller row read again later (the backfill) changes nothing.
    const older = emptyBatch()
    noteCostState(older, state('s1', 0.9, 30_000, 10, { 'claude-opus-5-5': 0.9 }))
    await db.writeServiceRows(older)

    const machine = emptyBatch()
    noteCostState(machine, state('s2', 0.8, 20_000, 5, { 'claude-opus-5-5': 0.8 }))
    machine.messages.set('n1', message('s2', 'n1', '2026-12-17T11:00:05Z', 'ABC-1'))
    await db.writeMachine('machine-1', rowsOf(machine))
    await db.writeMachine('machine-1', rowsOf(machine))
    // The machine's session resumed: its totals carried on and grew.
    const resumed = emptyBatch()
    noteCostState(resumed, state('s2', 1.2, 50_000, 9, { 'claude-opus-5-5': 1.2 }))
    await db.writeMachine('machine-1', rowsOf(resumed))
    await db.refreshStored()

    await client.connect()
    const sessions = await client.query(
      `select session_id, task, cli_cost, tally_cost, round(cost_gap::numeric, 2)::float as gap, responses, retry_ms, tool_ms,
         duration_ms, lines_added, lines_removed, started
       from session_cli_costs order by session_id`,
    )
    expect(sessions.rows).toEqual([
      { session_id: 's1', task: 'ABC-1', cli_cost: 1.5, tally_cost: 50, gap: -48.5, responses: '2', retry_ms: '800', tool_ms: '1500',
        duration_ms: '60000', lines_added: 30, lines_removed: 2, started: new Date('2026-12-17T10:00:00Z') },
      { session_id: 's2', task: 'ABC-1', cli_cost: 1.2, tally_cost: 25, gap: -23.8, responses: '1', retry_ms: '800', tool_ms: '1500',
        duration_ms: '50000', lines_added: 9, lines_removed: 2, started: new Date('2026-12-17T10:00:00Z') },
    ])
    const models = await client.query(
      `select session_id, model, cli_output, cli_cost, responses, output, tally_cost from session_cli_model_costs order by session_id, model`,
    )
    expect(models.rows).toEqual([
      { session_id: 's1', model: 'claude-haiku-5-5', cli_output: '2000000', cli_cost: 0.1, responses: '0', output: null, tally_cost: null },
      { session_id: 's1', model: 'claude-opus-5-5', cli_output: '2000000', cli_cost: 1.4, responses: '2', output: '2000000', tally_cost: 50 },
      { session_id: 's2', model: 'claude-opus-5-5', cli_output: '2000000', cli_cost: 1.2, responses: '1', output: '1000000', tally_cost: 25 },
    ])
    const tasks = await client.query(
      `select task, sessions, lines_added, lines_removed, round(cli_cost::numeric, 2)::float as cli_cost, tally_cost from task_cli_costs`,
    )
    expect(tasks.rows).toEqual([{ task: 'ABC-1', sessions: '2', lines_added: '39', lines_removed: '4', cli_cost: 2.7, tally_cost: 75 }])
  } finally {
    await client.end().catch(() => {})
    await db.close()
    await local.close()
    rmSync(dir, { recursive: true, force: true })
  }
}, 60_000)
