import { describe, expect, it } from 'vitest'
import type { LaunchEntry } from './dispatcher.js'
import { fixEpisodes, journalSessions, launchDays, taskSessions, withSessionFacts } from './launches.js'

const entry = (hour: number, task: string, sessionId: string, extra: Partial<LaunchEntry> = {}): LaunchEntry => ({
  at: new Date(Date.UTC(2026, 9, 10, hour)).toISOString(),
  project: 'ABC',
  task,
  sessionId,
  ...extra,
})

/** Every way a later entry changes what an earlier one gave. */
const JOURNAL: LaunchEntry[] = [
  entry(1, 'ABC-1', 's1'),
  entry(2, 'ABC-FIX', 'f1', { commit: 'red1' }),
  entry(3, 'ABC-1', 's1', { reason: 'limitStop' }),
  entry(4, 'ABC-1', 's2', { reason: 'resume', previous: 's1' }),
  entry(5, 'ABC-1', 's2', { reason: 'answer' }),
  entry(6, 'ABC-FIX', 'f1', { reason: 'landed', commit: 'green1' }),
  entry(7, 'ABC-1', 's3', { reason: 'relay', previous: 's2', cause: 'limit' }),
  entry(8, 'ABC-2', 's4', { reason: 'skip' }),
  entry(9, 'ABC-2', 's4'),
  entry(10, 'ABC-FIX', 'f2', { commit: 'red2' }),
  entry(11, 'ABC-1', 's3', { reason: 'postpone', blockers: ['ABC-2'] }),
]
const LIVE = [
  { task: 'ABC-1', sessionId: 'hand', startedAt: entry(12, '', '').at },
  { task: 'ABC-FIX', sessionId: 'f2', startedAt: entry(10, '', '').at },
  { task: 'ABC-3', sessionId: 'other', startedAt: entry(12, '', '').at },
]
const NOW = new Date(Date.UTC(2026, 9, 10, 20))

/** All the journal gives the page, as a copy that later reads cannot touch. */
const answers = (journal: LaunchEntry[]) =>
  structuredClone({ sessions: taskSessions(journal, LIVE), fixes: fixEpisodes(journal).episodes, days: launchDays(journal, NOW, 2) })

describe('a journal read as it grows (BTN-2810)', () => {
  it('answers after every entry as a journal read whole does', () => {
    const growing: LaunchEntry[] = []
    for (const next of JOURNAL) {
      growing.push(next)
      // A fresh array has nothing read yet.
      expect(answers(growing)).toEqual(answers([...growing]))
    }
  })

  it('leaves an answer already given as it was', () => {
    const journal = JOURNAL.slice(0, 2)
    const given = { sessions: journalSessions(journal, LIVE), fixes: fixEpisodes(journal).episodes }
    const before = structuredClone(given)
    for (const next of JOURNAL.slice(2)) journal.push(next)
    taskSessions(journal, LIVE)
    expect(given).toEqual(before)
  })

  it('reads a journal again once entries are taken out of it', () => {
    const journal = [...JOURNAL]
    answers(journal)
    // A removed demo project's rows leave the middle; as many entries come after.
    journal.splice(1, 2)
    journal.push(entry(13, 'ABC-4', 's5'), entry(14, 'ABC-4', 's5', { reason: 'answer' }))
    expect(answers(journal)).toEqual(answers([...journal]))
  })

  it('takes the account, the compactions and the agent as they are at each build', () => {
    const rows = journalSessions([entry(1, 'ABC-1', 's1')], [])
    expect(withSessionFacts(rows, () => null, () => 0, () => null)['ABC-1']![0]).toMatchObject({ account: null })
    const later = withSessionFacts(rows, () => 'john@example.com', () => 2, () => 'claude')
    expect(later['ABC-1']![0]).toMatchObject({ account: 'john@example.com', compactions: 2, agent: 'claude' })
    expect(rows['ABC-1']![0]).not.toHaveProperty('account')
  })
})
