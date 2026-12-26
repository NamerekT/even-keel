import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { migrate, pgliteDb } from '../../tally/src/migrations.js'
import { refreshStored } from '../../tally/src/stored.js'
import { excludingProjects, onMachine } from './base-sql.js'
import { DEFAULT_LEAK_NORMS, type OverEstimateLeak } from './leaks.js'
import { mapOverEstimate, OVER_ESTIMATE } from './leaks-reader.js'

// "Far over the estimate" counts a task's work, the wait for its commands apart (BTN-2518). Every task is estimated
// at 10 minutes and has one session with one turn from 10:00.

let db: PGlite
let leak: OverEstimateLeak
const read = async () => {
  const params = [['ABC'], ['/abc'], 'UTC', 'all', null, [], [], '2026-11-02', '2026-11-02', 'ABC']
  const bound = onMachine(excludingProjects(OVER_ESTIMATE, params.length + 1), params.length + 2)
  return (await db.query<Record<string, unknown>>(bound, [...params, [], null])).rows
}

const at = (minute: number) => `'2026-11-02T${String(10 + Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}:00Z'`

/** A call of session `s<task>` from one minute of its turn to another; `null` — its answer never came. */
const call = (id: string, task: number, from: number, to: number | null, command: string | null, agent = '') =>
  `('${id}', 's${task}', 'm${task}${agent}', '${command === null ? 'Read' : 'Bash'}', 'x', ${command === null ? 'null' : `'${command}'`}, ${at(from)}, ${to === null ? 'null' : at(to)})`

/** Task number → the length of its turn, minutes. */
const TURNS: Record<number, number> = { 1: 60, 2: 60, 3: 60, 4: 40, 5: 20, 6: 40 }

beforeAll(async () => {
  db = await PGlite.create()
  await migrate(pgliteDb(db))
  const tasks = Object.keys(TURNS)
  await db.exec(`insert into sessions (session_id, account, launch_task, launch_reason) values ${tasks.map((n) => `('s${n}', 'a', 'ABC-${n}', 'launch')`).join(', ')}`)
  await db.exec(`insert into messages (message_id, session_id, agent_id, account, project_dir, task, at, model, input, cache_write_5m, cache_write_1h, cache_read, output) values
    ${[...tasks.map((n) => [n, 'null']), ['4x', `'x'`]].map(([n, agent]) => `('m${n}', 's${n![0]}', ${agent}, 'a', 'C:/abc', 'ABC-${n![0]}', ${at(0)}, 'claude-opus-5-5', 1, 0, 0, 0, 0)`).join(', ')}`)
  await db.exec(`insert into turns (session_id, start_uuid, start, started_at, ended_at, replies, ask_s, limited) values
    ${tasks.map((n) => `('s${n}', 'u${n}', 'prompt', ${at(0)}, ${at(TURNS[Number(n)]!)}, 1, 0, false)`).join(', ')}`)
  await db.exec(`insert into tasks (task, title, status, estimate_h, done) values ${tasks.map((n) => `('ABC-${n}', 'Task ${n}', 'Done', ${10 / 60}, true)`).join(', ')}`)
  await db.exec(`insert into tool_calls (tool_use_id, session_id, message_id, name, brief, command, at, result_at) values
    ${[
      // ABC-1: 50 minutes of work; a command of a minute and a file read for long are work.
      call('a1', 1, 0, 10, 'npm test'),
      call('a2', 1, 20, 21, 'git status'),
      call('a3', 1, 30, 40, null),
      // ABC-2: 25 of work, 35 of waiting: two commands side by side are one wait, and the later one adds only its rest.
      call('b1', 2, 0, 20, 'cd /abc && npm test'),
      call('b2', 2, 1, 20, 'cat docs/a.md'),
      call('b3', 2, 10, 25, 'npm run build'),
      call('b4', 2, 30, 40, 'npm test'),
      // ABC-3: a command outlives its turn (the session was cut): only what the turn holds is waited. One has no answer.
      call('c1', 3, 20, 170, 'npm run dev'),
      call('c2', 3, 5, null, 'npm start'),
      // ABC-4: a subagent's command is its own; the session worked meanwhile.
      call('d1', 4, 0, 30, 'npm test', 'x'),
      // ABC-5: within the norm with its wait too.
      call('e1', 5, 0, 15, 'npm test'),
      // ABC-6: exactly at the norm by its work.
      call('f1', 6, 0, 10, 'npm test'),
    ].join(', ')}`)
  await refreshStored(db)
  leak = mapOverEstimate(await read(), DEFAULT_LEAK_NORMS)
}, 30_000)

afterAll(async () => { await db?.close() })

it('judges a task by its work, the wait for commands longer than a minute left out', () => {
  expect(leak).toMatchObject({ over: true, closed: 6, count: 3 })
  expect(leak.rows.map((row) => [row.task, row.workMin, row.waitMin, row.ratio])).toEqual([['ABC-1', 50, 10, 5], ['ABC-4', 40, 0, 4], ['ABC-6', 30, 10, 3]])
})

it('counts apart the tasks that are over the norm only with their wait, the longest wait first', () => {
  expect(leak.waited).toMatchObject({ count: 2, minutes: 75 })
  expect(leak.waited.rows.map((row) => [row.task, row.workMin, row.waitMin])).toEqual([['ABC-3', 20, 40], ['ABC-2', 25, 35]])
})

it('names the longest commands of a task, one run from another folder the same, a short one beside a long one left out', () => {
  const commandsOf = (task: string) => [...leak.rows, ...leak.waited.rows].find((row) => row.task === task)!.commands
  expect(commandsOf('ABC-2')).toEqual([
    { command: 'npm test', times: 2, minutes: 30, sessionId: 's2', callId: 'b1' },
    { command: 'npm run build', times: 1, minutes: 5, sessionId: 's2', callId: 'b3' },
  ])
  expect(commandsOf('ABC-3')).toEqual([{ command: 'npm run dev', times: 1, minutes: 40, sessionId: 's3', callId: 'c1' }])
  expect(commandsOf('ABC-4')).toEqual([])
})

it('stays a finding when tasks are over the norm only with their wait, and is none when all are within it', async () => {
  const of = async (task: string) => mapOverEstimate((await read()).filter((row) => row.task === task), DEFAULT_LEAK_NORMS)
  expect(await of('ABC-2')).toMatchObject({ over: true, count: 0, rows: [], waited: { count: 1, minutes: 35 } })
  expect(await of('ABC-5')).toMatchObject({ over: false, count: 0, waited: { count: 0, minutes: 0, rows: [] } })
})
