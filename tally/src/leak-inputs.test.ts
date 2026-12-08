import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import pg from 'pg'
import { describe, expect, it } from 'vitest'
import { compact } from './compact.js'
import { TallyDb } from './db.js'
import { backfillLeakInputs } from './db-leak-inputs.js'
import { openLocalTally } from './local.js'
import { migrate, pgliteDb, STEPS } from './migrations.js'
import { BatchBuilder, commandLine, type LineRow } from './parse.js'

// Schema step 26 (BTN-2030): the size of a tool's answer, the command of a call and the text a hook adds to a message.

const at = '2026-12-01T10:00:00.000Z'
const big = 'y'.repeat(5000)
const assistant = {
  type: 'assistant', uuid: 'a1', sessionId: 's1', timestamp: at,
  message: { id: 'm1', model: 'claude-opus-5-5', content: [
    { type: 'tool_use', id: 't1', name: 'Bash', input: { command: '  npm test\t\nmore' } },
    { type: 'tool_use', id: 't2', name: 'Read', input: { file_path: '/x' } },
  ] },
}
const user = {
  type: 'user', uuid: 'u1', sessionId: 's1', timestamp: at,
  message: { role: 'user', content: [
    { type: 'tool_result', tool_use_id: 't1', content: big },
    { type: 'tool_result', tool_use_id: 't2', content: [{ type: 'text', text: 'abc' }, { type: 'image', source: { data: 'zzzz' } }, { type: 'text', text: 'de' }] },
  ] },
}
const hook = {
  type: 'attachment', uuid: 'h1', sessionId: 's1', timestamp: at,
  attachment: { type: 'hook_additional_context', content: ['first', 'x'.repeat(3000)], hookName: 'PostToolUse:Bash', hookEvent: 'PostToolUse', toolUseID: 't1' },
}
const other = { type: 'attachment', uuid: 'o1', sessionId: 's1', timestamp: at, attachment: { type: 'todo_reminder', content: 'z' } }
const HOOKS = 'select uuid, session_id, event, hook, tool_use_id, chars, length(text) as text_length from hook_texts'
const CALLS = 'select tool_use_id, result_chars, command from tool_calls order by tool_use_id'
const expectedCalls = [
  { tool_use_id: 't1', result_chars: 5000, command: 'npm test' },
  { tool_use_id: 't2', result_chars: 5, command: null },
]
const expectedHook = { uuid: 'h1', session_id: 's1', event: 'PostToolUse', hook: 'PostToolUse:Bash', tool_use_id: 't1', chars: 3006, text_length: 2000 }

const lineOf = (raw: Record<string, unknown>): LineRow =>
  ({ uuid: raw.uuid as string, sessionId: 's1', agentId: null, type: raw.type as string, at, raw: compact(raw) })

describe('parse', () => {
  it('keeps the answer size of every result and the first line of a command', () => {
    const builder = new BatchBuilder({ account: 'global', launches: new Map() })
    for (const line of [assistant, user]) builder.push(JSON.stringify(line))
    expect([...builder.batch.calls.values()].map((call) => call.command)).toEqual(['npm test', null])
    expect([...builder.batch.results.values()].map((result) => result.resultChars)).toEqual([5000, 5])
  })

  it('takes no command from a blank line or a value other than a string', () => {
    expect(commandLine(' \r\nls')).toBeNull()
    expect(commandLine(42)).toBeNull()
    expect(commandLine('x'.repeat(400))).toHaveLength(300)
  })
})

it('writes the answer sizes, commands and hook texts a machine sends', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tally-leak-inputs-'))
  const local = await openLocalTally(join(dir, 'db'), () => {})
  const db = await TallyDb.connect(local.settings)
  const client = new pg.Client(local.settings)
  try {
    await db.migrate()
    const builder = new BatchBuilder({ account: 'global', launches: new Map() })
    for (const line of [assistant, user]) builder.push(JSON.stringify(line))
    const batch = builder.batch
    await db.writeMachine('machine-1', {
      lines: [hook, other].map(lineOf), messages: [], calls: [...batch.calls.values()], results: [...batch.results.values()], sessions: [],
    })

    await client.connect()
    expect((await client.query(CALLS)).rows).toEqual(expectedCalls)
    expect((await client.query(HOOKS)).rows).toEqual([expectedHook])
  } finally {
    await client.end().catch(() => {})
    await db.close()
    await local.close()
    rmSync(dir, { recursive: true, force: true })
  }
}, 60_000)

it('fills the rows of a v25 database from their raw lines, a batch of sessions at a time', async () => {
  const db = await PGlite.create()
  try {
    await db.exec(`set timezone = 'UTC'`)
    await migrate(pgliteDb(db), STEPS.slice(0, 25))
    for (const raw of [assistant, user, hook, other]) {
      await db.query('insert into lines (uuid, session_id, type, at) values ($1, $2, $3, $4)', [raw.uuid, 's1', raw.type, at])
      await db.query('insert into line_raws (uuid, raw) values ($1, $2)', [raw.uuid, compact(raw)])
    }
    await db.query(`insert into sessions (session_id, account) values ('s0', 'global'), ('s1', 'global')`)
    await db.query(`insert into tool_calls (tool_use_id, session_id, name, input_hash, brief) values
      ('t1', 's1', 'Bash', 'h', 'npm test'), ('t2', 's1', 'Read', 'h', '/x')`)
    await migrate(pgliteDb(db))
    expect((await db.query(HOOKS)).rows).toEqual([])

    const queryable = pgliteDb(db)
    expect(await backfillLeakInputs(queryable, '', 1)).toBe('s0')
    expect((await db.query(CALLS)).rows).toEqual(expectedCalls.map((call) => ({ ...call, result_chars: null, command: null })))
    expect(await backfillLeakInputs(queryable, 's0', 1)).toBe('s1')
    expect(await backfillLeakInputs(queryable, 's1', 1)).toBeNull()

    expect((await db.query(CALLS)).rows).toEqual(expectedCalls)
    expect((await db.query(HOOKS)).rows).toEqual([expectedHook])
  } finally {
    await db.close()
  }
}, 60_000)
