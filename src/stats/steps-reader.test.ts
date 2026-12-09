import { describe, expect, it } from 'vitest'
import { readTasksActive, type StepsDb } from './steps-reader.js'

const dbOf = (rows: Record<string, unknown>[]): StepsDb & { asked: unknown[][] } => {
  const asked: unknown[][] = []
  return {
    asked,
    base: async () => [],
    plain: async (_sql, params) => {
      asked.push(params)
      return rows
    },
  }
}

describe('readTasksActive', () => {
  it("gives each task's active seconds from Tally's task times in one query", async () => {
    const db = dbOf([
      { task: 'ABC-1', active_s: '2040' },
      { task: 'ABC-2', active_s: '60.5' },
    ])
    expect(await readTasksActive(db, ['ABC-1', 'ABC-2', 'ABC-3'])).toEqual({ 'ABC-1': 2040, 'ABC-2': 60.5 })
    expect(db.asked).toEqual([[['ABC-1', 'ABC-2', 'ABC-3']]])
  })

  it('leaves out a task without a session and asks nothing for no tasks', async () => {
    expect(await readTasksActive(dbOf([]), ['ABC-2'])).toEqual({})
    const none = dbOf([])
    expect(await readTasksActive(none, [])).toEqual({})
    expect(none.asked).toEqual([])
  })
})
