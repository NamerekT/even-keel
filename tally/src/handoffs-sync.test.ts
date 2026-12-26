import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import pg from 'pg'
import { expect, it } from 'vitest'
import type { HandoffSnapshot } from '../../src/chain/snapshots.js'
import { TallyDb } from './db.js'
import { refreshHandoffs } from './handoffs.js'
import { openLocalTally } from './local.js'

// Rows loaded while the snapshots came without their notes (BTN-2549); the fix's one moved onto its episode since.
const OLD_ROWS = `
insert into handoffs (session_id, previous, task, reason, source, prompt) values
  ('noted', 'a', 'BTN-FIX.2', 'checkpoint', 'even-keel', 'x'), ('bare', 'b', 'ABC-1', 'relay', 'even-keel', 'x');`

const snapshot = (sessionId: string, task: string, note: string | null): HandoffSnapshot =>
  ({ at: '2026-11-20T10:00:00.000Z', task, sessionId, previous: 'a', reason: 'checkpoint', prompt: 'x', notePath: null, note })

it('gives a loaded snapshot the note it was saved without', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tally-handoffs-'))
  const local = await openLocalTally(join(dir, 'db'), () => {})
  const db = await TallyDb.connect(local.settings)
  const client = new pg.Client(local.settings)
  try {
    await db.migrate()
    await client.connect()
    await client.query(OLD_ROWS)
    const saved = [snapshot('noted', 'BTN-FIX', '# Handoff note'), snapshot('bare', 'ABC-1', null)]

    expect(await refreshHandoffs(db, saved, [], [])).toBe(1)

    const { rows } = await client.query('select session_id, task, note from handoffs order by session_id')
    expect(rows).toEqual([
      { session_id: 'bare', task: 'ABC-1', note: null },
      { session_id: 'noted', task: 'BTN-FIX.2', note: '# Handoff note' },
    ])
    expect(await refreshHandoffs(db, saved, [], [])).toBe(0)
  } finally {
    await client.end()
    await db.close()
    await local.close()
    rmSync(dir, { recursive: true, force: true })
  }
}, 60_000)
