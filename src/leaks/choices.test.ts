import { afterAll, beforeAll, expect, it } from 'vitest'
import { openDatabase, type Db } from '../storage/database.js'
import { LeakChoices } from './choices.js'

// What a project chose in the "Connected but barely used" window (BTN-2032).

let db: Db

beforeAll(async () => {
  db = await openDatabase(undefined)
}, 60_000)

afterAll(async () => { await db?.close() })

it('keeps a choice per project and item, a new one over the old, and drops it on return', async () => {
  const choices = await LeakChoices.load(db)
  await choices.choose('p1', 'mcp', 'docs', 'postpone', '2026-12-07T10:00:00.000Z')
  await choices.choose('p1', 'skill', 'video', 'keep', '2026-12-07T10:00:00.000Z')
  await choices.choose('p2', 'mcp', 'docs', 'keep', '2026-12-07T10:00:00.000Z')
  await choices.choose('p1', 'mcp', 'docs', 'keep', '2026-12-08T10:00:00.000Z')
  expect(choices.of('p1')).toEqual([
    { kind: 'mcp', name: 'docs', choice: 'keep', at: '2026-12-08T10:00:00.000Z' },
    { kind: 'skill', name: 'video', choice: 'keep', at: '2026-12-07T10:00:00.000Z' },
  ])
  expect(await choices.drop('p1', 'skill', 'video')).toBe(true)
  expect(await choices.drop('p1', 'skill', 'video')).toBe(false)
  expect((await LeakChoices.load(db)).of('p1')).toEqual([{ kind: 'mcp', name: 'docs', choice: 'keep', at: '2026-12-08T10:00:00.000Z' }])
  choices.forget('p2')
  expect(choices.of('p2')).toEqual([])
})
