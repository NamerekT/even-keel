import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'
import { migrate, pgliteDb } from './migrations.js'

const SESSIONS = [
  ['claude-silent', 'cli', 0],
  ['codex-silent', 'codex-exec', 0],
  ['opencode-silent', 'opencode', 0],
  ['copilot-silent', 'copilot', 0],
  ['codex-called', 'codex', 2],
] as const

it("gives the audit no tool counts, rather than zero, for another agent's session without a recorded call", async () => {
  const db = await PGlite.create()
  try {
    await migrate(pgliteDb(db))
    for (const [session, entrypoint, calls] of SESSIONS) {
      await db.query(`insert into sessions (session_id, account) values ($1, 'a')`, [session])
      await db.query(
        `insert into messages (message_id, session_id, account, entrypoint, at, input, cache_write_5m, cache_write_1h, cache_read, output)
         values ($1, $1, 'a', $2, '2026-10-01T10:00:00Z', 1, 0, 0, 0, 1)`,
        [session, entrypoint],
      )
      for (let index = 0; index < calls; index++) {
        await db.query(`insert into tool_calls (tool_use_id, session_id, name, input_hash, brief) values ($1, $2, 'Shell', 'h', 'Shell ls')`, [`${session}-${index}`, session])
      }
    }
    const { rows } = await db.query('select session_id, tool_calls::int, tool_errors::int, tool_denied::int from audit_sessions order by session_id')
    const unknown = { tool_calls: null, tool_errors: null, tool_denied: null }
    expect(rows).toEqual([
      { session_id: 'claude-silent', tool_calls: 0, tool_errors: 0, tool_denied: 0 },
      { session_id: 'codex-called', tool_calls: 2, tool_errors: 0, tool_denied: 0 },
      { session_id: 'codex-silent', ...unknown },
      { session_id: 'copilot-silent', ...unknown },
      { session_id: 'opencode-silent', ...unknown },
    ])
  } finally {
    await db.close()
  }
}, 30_000)
