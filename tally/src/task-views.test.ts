import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { migrate, pgliteDb } from './migrations.js'

// The task of a message and of a session (BTN-79) on the whole schema in an in-memory PGlite.

// A message's task came from its branch when the branch is `<task>/…`, otherwise from its worktree folder.
type Message = [id: string, session: string, task: string | null, at: string, branch?: string]

describe('task of a message', () => {
  let db: PGlite

  beforeAll(async () => {
    db = await PGlite.create()
    await db.exec(`set timezone = 'UTC'`)
    await migrate(pgliteDb(db))
    await db.exec(`insert into sessions (session_id, account, launch_task) values
      ('chain', 'a', 'ABC-1'), ('manual', 'a', null), ('plain', 'a', null), ('visit', 'a', null),
      ('started', 'a', null), ('mostly', 'a', null), ('half', 'a', null)`)
    const messages: Message[] = [
      ['c1', 'chain', null, '2026-10-01T10:00:00Z'],
      ['c2', 'chain', 'ABC-9', '2026-10-01T10:01:00Z'],
      ['m1', 'manual', null, '2026-10-01T11:00:00Z', 'dev'],
      ['m2', 'manual', 'ABC-2', '2026-10-01T11:01:00Z', 'abc-2/fix'],
      ['m3', 'manual', 'ABC-3', '2026-10-01T11:02:00Z', 'abc-3/fix'],
      ['m4', 'manual', null, '2026-10-01T11:03:00Z', 'dev'],
      ['p1', 'plain', null, '2026-10-01T12:00:00Z'],
      ['o1', 'orphan', 'ABC-4', '2026-10-01T13:00:00Z'],
      // A manual session on the project's branch that ran one command in a task's worktree, then worked on a branch.
      ['v1', 'visit', null, '2026-10-02T10:00:00Z', 'dev'],
      ['v2', 'visit', 'ABC-5', '2026-10-02T10:01:00Z', 'dev'],
      ['v3', 'visit', null, '2026-10-02T10:02:00Z', 'dev'],
      ['v4', 'visit', null, '2026-10-02T10:03:00Z', 'dev'],
      ['s1', 'started', 'ABC-6', '2026-10-02T11:00:00Z', 'dev'],
      ['s2', 'started', null, '2026-10-02T11:01:00Z', 'dev'],
      ['s3', 'started', null, '2026-10-02T11:02:00Z', 'dev'],
      ['y1', 'mostly', null, '2026-10-02T12:00:00Z', 'dev'],
      ['y2', 'mostly', 'ABC-7', '2026-10-02T12:01:00Z', 'dev'],
      ['y3', 'mostly', 'ABC-7', '2026-10-02T12:02:00Z', 'dev'],
      ['h1', 'half', null, '2026-10-02T13:00:00Z', 'dev'],
      ['h2', 'half', 'ABC-8', '2026-10-02T13:01:00Z', 'dev'],
    ]
    for (const [id, session, task, at, branch] of messages) {
      await db.query(
        `insert into messages (message_id, session_id, account, task, branch, at, input, cache_write_5m, cache_write_1h, cache_read, output)
         values ($1, $2, 'a', $3, $4, $5, 0, 0, 0, 0, 0)`,
        [id, session, task, branch ?? null, at],
      )
    }
  }, 30_000)

  afterAll(async () => {
    await db?.close()
  })

  async function tasks(): Promise<Record<string, string | null>> {
    const { rows } = await db.query<{ message_id: string; task: string | null }>(
      'select message_id, task from message_costs order by message_id',
    )
    return Object.fromEntries(rows.map((row) => [row.message_id, row.task]))
  }

  it('gives every message of a chain session its launch task', async () => {
    const found = await tasks()
    expect([found.c1, found.c2]).toEqual(['ABC-1', 'ABC-1'])
  })

  it('gives every message of a manual session the task of its first message with one', async () => {
    const found = await tasks()
    expect([found.m1, found.m2, found.m3, found.m4]).toEqual(['ABC-2', 'ABC-2', 'ABC-2', 'ABC-2'])
  })

  it('gives a manual session no task of a worktree it only passed through', async () => {
    const found = await tasks()
    expect([found.v1, found.v2, found.v3, found.v4]).toEqual([null, null, null, null])
  })

  it('gives a session started in a worktree the task of that folder', async () => {
    const found = await tasks()
    expect([found.s1, found.s2, found.s3]).toEqual(['ABC-6', 'ABC-6', 'ABC-6'])
  })

  it('gives a session that spent most of its responses in a worktree the task of that folder', async () => {
    const found = await tasks()
    expect([found.y1, found.y2, found.y3]).toEqual(['ABC-7', 'ABC-7', 'ABC-7'])
  })

  it('gives a worktree no session that spent only half of its responses there', async () => {
    const found = await tasks()
    expect([found.h1, found.h2]).toEqual([null, null])
  })

  it('leaves a session without any task without one', async () => {
    expect((await tasks()).p1).toBeNull()
  })

  it('keeps the own task of a message whose session is unknown', async () => {
    expect((await tasks()).o1).toBe('ABC-4')
  })

  it('agrees with session_tasks for every session', async () => {
    const { rows } = await db.query<{ session_id: string; task: string | null }>(`
      select distinct c.session_id, c.task from message_costs c
      except
      select session_id, task from session_tasks`)
    expect(rows.filter((row) => row.session_id !== 'orphan')).toEqual([])
  })

  it('names the model family of a Codex task sol', async () => {
    await db.exec(`insert into sessions (session_id, account, launch_task) values ('codex', 'codex', 'ABC-7')`)
    await db.query(
      `insert into messages (message_id, session_id, account, model, at, input, cache_write_5m, cache_write_1h, cache_read, output)
       values ('x1', 'codex', 'codex', 'gpt-6.1-sol', '2026-10-01T14:00:00Z', 1, 0, 0, 0, 1)`,
    )
    const { rows } = await db.query<{ model_family: string | null }>(`select model_family from task_estimates where task = 'ABC-7'`)
    expect(rows).toEqual([{ model_family: 'sol' }])
  })
})

describe('cost by milestone', () => {
  let db: PGlite

  beforeAll(async () => {
    db = await PGlite.create()
    await db.exec(`set timezone = 'UTC'`)
    await migrate(pgliteDb(db))
    await db.exec(`insert into model_prices (model, input, output, cache_read, cache_write_5m, cache_write_1h) values ('m', 1, 1, 1, 1, 1)`)
    await db.exec(`insert into tasks (task, title, milestone, done) values
      ('ABC-1', 'One', 'v1.0', true), ('ABC-2', 'Two', 'v1.0', false), ('ABC-3', 'Three', 'v2.0', true)`)
    const sessions = [
      ['s1', 'ABC-1', 1],
      ['s2', 'ABC-1', 2],
      ['s3', 'ABC-2', 3],
      ['s4', 'ABC-3', 4],
      ['s5', 'XYZ-1', 5],
    ] as const
    for (const [session, task, millions] of sessions) {
      await db.query(`insert into sessions (session_id, account, launch_task) values ($1, 'a', $2)`, [session, task])
      await db.query(
        `insert into messages (message_id, session_id, account, model, at, input, cache_write_5m, cache_write_1h, cache_read, output)
         values ($1, $1, 'a', 'm', '2026-10-01T10:00:00Z', $2, 0, 0, 0, 0)`,
        [session, millions * 1_000_000],
      )
    }
  }, 30_000)

  afterAll(async () => {
    await db?.close()
  })

  it('sums the tasks of each milestone of a project', async () => {
    const { rows } = await db.query<{ project: string; milestone: string | null; tasks: number; done: number; sessions: number; cost: number }>(
      'select project, milestone, tasks::int, done::int, sessions::int, cost::float8 from milestone_costs order by project, milestone',
    )
    expect(rows).toEqual([
      { project: 'ABC', milestone: 'v1.0', tasks: 2, done: 1, sessions: 3, cost: 6 },
      { project: 'ABC', milestone: 'v2.0', tasks: 1, done: 1, sessions: 1, cost: 4 },
      { project: 'XYZ', milestone: null, tasks: 1, done: 0, sessions: 1, cost: 5 },
    ])
  })
})

type Followed = [task: string, labels: string[], related: string[], createdAt: string | null]

describe('follow-ups over a task', () => {
  let db: PGlite

  beforeAll(async () => {
    db = await PGlite.create()
    await db.exec(`set timezone = 'UTC'`)
    await migrate(pgliteDb(db))
    const tasks: Followed[] = [
      ['ABC-1', ['Bug'], ['ABC-2', 'ABC-3', 'ABC-4', 'ABC-5', 'ABC-6', 'ABC-8'], '2026-09-30T10:00:00Z'],
      ['ABC-2', ['Bug'], ['ABC-1'], '2026-10-02T10:00:00Z'],
      ['ABC-3', ['Переделка'], ['ABC-1'], '2026-10-03T10:00:00Z'],
      ['ABC-4', ['Bug'], ['ABC-1'], '2026-10-01T11:00:00Z'],
      ['ABC-5', ['Opus'], ['ABC-1'], '2026-10-04T10:00:00Z'],
      ['ABC-6', ['Bug'], ['ABC-1'], null],
      ['ABC-8', ['Rework'], ['ABC-1'], '2026-10-05T10:00:00Z'],
    ]
    for (const [task, labels, related, createdAt] of tasks) {
      await db.query(`insert into tasks (task, title, labels, related, created_at) values ($1, $1, $2, $3, $4)`, [task, labels, related, createdAt])
    }
    const sessions = [
      ['s1', 'ABC-1', '2026-10-01T12:00:00Z'],
      ['s1-early', 'ABC-1', '2026-10-01T09:00:00Z'],
      ['s2', 'ABC-2', '2026-10-02T15:00:00Z'],
      ['s7', 'ABC-7', '2026-10-05T10:00:00Z'],
    ] as const
    for (const [session, task, lastAt] of sessions) {
      await db.query(`insert into sessions (session_id, account, launch_task, last_at) values ($1, 'a', $2, $3)`, [session, task, lastAt])
    }
  }, 30_000)

  afterAll(async () => {
    await db?.close()
  })

  it('counts the related Bug, Переделка and Rework tasks created after the last session, the later one being the follow-up', async () => {
    const { rows } = await db.query<{ task: string; last_at: string; followups: number; followup_tasks: string[] }>(
      'select task, last_at::text, followups::int, followup_tasks from task_followups order by task',
    )
    expect(rows).toEqual([
      { task: 'ABC-1', last_at: '2026-10-01 12:00:00+00', followups: 3, followup_tasks: ['ABC-2', 'ABC-3', 'ABC-8'] },
      { task: 'ABC-2', last_at: '2026-10-02 15:00:00+00', followups: 0, followup_tasks: [] },
      { task: 'ABC-7', last_at: '2026-10-05 10:00:00+00', followups: 0, followup_tasks: [] },
    ])
  })

  it('keeps the rework column only in audit_tasks, for the audit skills already installed (BTN-2278)', async () => {
    const { rows } = await db.query<{ table_name: string }>(`select table_name from information_schema.columns where column_name = 'rework'`)
    expect(rows).toEqual([{ table_name: 'audit_tasks' }])
    const repeats = await db.query('select task, sessions::int, labels, related from task_repeats order by task')
    expect(repeats.rows).toEqual([
      { task: 'ABC-1', sessions: 2, labels: ['Bug'], related: ['ABC-2', 'ABC-3', 'ABC-4', 'ABC-5', 'ABC-6', 'ABC-8'] },
      { task: 'ABC-2', sessions: 1, labels: ['Bug'], related: ['ABC-1'] },
      { task: 'ABC-7', sessions: 1, labels: null, related: null },
    ])
  })
})

type Named = [session: string, branchTask: string | null, custom: string | null, ai: string | null, prompt: string | null, launch?: string]

describe('task named by the session itself', () => {
  let db: PGlite

  beforeAll(async () => {
    db = await PGlite.create()
    await db.exec(`set timezone = 'UTC'`)
    await migrate(pgliteDb(db))
    const sessions: Named[] = [
      ['other', 'CBL-157', null, 'CBL-169', 'делай CBL-169'],
      ['lower', 'CBL-157', null, 'Кеширование путей', 'делаем cbl-170 потому что'],
      ['own', 'CBL-157', null, 'CBL-157 подзадачи', 'посмотри подзадачи CBL-157, кроме CBL-160'],
      ['own-late', 'CBL-157', null, null, 'сравни CBL-160 с CBL-157'],
      ['title-first', 'CBL-157', null, 'CBL-143', 'глянь, вроде CBL-127 уже сделали'],
      ['custom', 'CBL-157', 'CBL-171', 'CBL-165', 'делай CBL-165'],
      ['silent', 'CBL-157', null, 'Названия планет', 'придумай названия планет'],
      ['foreign', 'CBL-157', null, 'Even Keel', 'посмотри BTN-80'],
      ['digits', 'CBL-157', null, null, 'XCBL-12 и CBL-X не задачи этой ветки'],
      ['chain', 'CBL-157', null, 'CBL-169', 'делай CBL-169', 'CBL-158'],
      ['main', null, null, 'CBL-169', 'делай CBL-169'],
    ]
    for (const [session, task, custom, ai, prompt, launch] of sessions) {
      await db.query(
        `insert into sessions (session_id, account, custom_title, ai_title, prompt, launch_task) values ($1, 'a', $2, $3, $4, $5)`,
        [session, custom, ai, prompt, launch ?? null],
      )
      await db.query(
        `insert into messages (message_id, session_id, account, task, at, input, cache_write_5m, cache_write_1h, cache_read, output)
         values ($1, $1, 'a', $2, '2026-10-01T10:00:00Z', 0, 0, 0, 0, 0)`,
        [session, task],
      )
    }
  }, 30_000)

  afterAll(async () => {
    await db?.close()
  })

  async function tasks(): Promise<Record<string, string | null>> {
    const { rows } = await db.query<{ session_id: string; task: string | null }>('select session_id, task from session_tasks')
    return Object.fromEntries(rows.map((row) => [row.session_id, row.task]))
  }

  it('trusts the prompt and the title over the branch when they name another task of its project', async () => {
    const found = await tasks()
    expect([found.other, found.lower]).toEqual(['CBL-169', 'CBL-170'])
  })

  it('keeps the branch task when the session names it anywhere', async () => {
    const found = await tasks()
    expect([found.own, found['own-late']]).toEqual(['CBL-157', 'CBL-157'])
  })

  it('reads the custom title first, then the generated title, then the prompt', async () => {
    const found = await tasks()
    expect([found['title-first'], found.custom]).toEqual(['CBL-143', 'CBL-171'])
  })

  it('keeps the branch task when the session names no task of its project', async () => {
    const found = await tasks()
    expect([found.silent, found.foreign, found.digits]).toEqual(['CBL-157', 'CBL-157', 'CBL-157'])
  })

  it('leaves the launch journal and sessions without a branch task alone', async () => {
    const found = await tasks()
    expect([found.chain, found.main]).toEqual(['CBL-158', null])
  })
})
