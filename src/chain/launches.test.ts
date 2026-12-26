import { describe, expect, it } from 'vitest'
import type { LaunchEntry } from './dispatcher.js'
import { fixEpisodes, handoffsOf, isLaunch, launchDays, launchedProjects, ranSince, sessionLaunchMachine, taskSessions, taskSources, withLaunchMachine } from './launches.js'

function launch(at: Date, project: string): LaunchEntry {
  return { at: at.toISOString(), project, task: `${project}-1`, sessionId: 's' }
}

describe('launchDays', () => {
  const now = new Date(2026, 0, 10, 15, 0)

  it('returns one entry per local day, oldest first, ending today', () => {
    const days = launchDays([], now, 3)
    expect(days).toEqual([
      { day: '2026-01-08', counts: {} },
      { day: '2026-01-09', counts: {} },
      { day: '2026-01-10', counts: {} },
    ])
  })

  it('counts launches per project on the local day they happened', () => {
    const entries = [
      launch(new Date(2026, 0, 9, 0, 5), 'ABC'),
      launch(new Date(2026, 0, 9, 23, 55), 'ABC'),
      launch(new Date(2026, 0, 9, 12, 0), 'XYZ'),
      launch(new Date(2026, 0, 10, 9, 0), 'XYZ'),
    ]
    expect(launchDays(entries, now, 2)).toEqual([
      { day: '2026-01-09', counts: { ABC: 2, XYZ: 1 } },
      { day: '2026-01-10', counts: { XYZ: 1 } },
    ])
  })

  it('leaves out launches older than the window and crosses month boundaries', () => {
    const entries = [launch(new Date(2025, 11, 31, 10, 0), 'ABC'), launch(new Date(2025, 11, 30, 10, 0), 'ABC')]
    expect(launchDays(entries, new Date(2026, 0, 1, 8, 0), 2)).toEqual([
      { day: '2025-12-31', counts: { ABC: 1 } },
      { day: '2026-01-01', counts: {} },
    ])
  })

  it('does not count the chain letting go of a task as a launch', () => {
    const at = new Date(2026, 0, 10, 9, 0).toISOString()
    const entries: LaunchEntry[] = [
      { at, project: 'ABC', task: 'ABC-1', sessionId: 's', reason: 'postpone', blockers: ['ABC-2'] },
      { at, project: 'ABC', task: 'ABC-1', sessionId: 's', reason: 'skip' },
    ]
    expect(launchDays(entries, now, 1)).toEqual([{ day: '2026-01-10', counts: {} }])
  })

  it('does not count a pull request opened on the session\'s mark as a launch (BTN-863)', () => {
    const at = new Date(2026, 0, 10, 9, 0).toISOString()
    const entries: LaunchEntry[] = [
      { at, project: 'ABC', task: 'ABC-1', sessionId: 's' },
      { at, project: 'ABC', task: 'ABC-1', sessionId: 's', reason: 'opened' },
    ]
    expect(launchDays(entries, now, 1)).toEqual([{ day: '2026-01-10', counts: { ABC: 1 } }])
    expect(isLaunch(entries[1]!)).toBe(false)
    expect(taskSessions(entries, [])['ABC-1']!.map((row) => [row.sessionId, row.how, row.resumed])).toEqual([['s', 'launch', 0]])
  })

  it('skips entries with an unreadable time', () => {
    const entries = [{ at: 'garbage', project: 'ABC', task: 'ABC-1', sessionId: 's' }]
    expect(launchDays(entries, now, 1)).toEqual([{ day: '2026-01-10', counts: {} }])
  })

  it('counts a removed project under the prefix of its tasks, not its id', () => {
    const at = new Date(2026, 0, 10, 9, 0).toISOString()
    const entries: LaunchEntry[] = [
      { at, project: 'f00d-1', task: 'ABC-1', sessionId: 's' },
      { at, project: 'dead-2', task: 'OLD-7', sessionId: 's' },
      { at, project: 'dead-2', task: 'OLD-FIX', sessionId: 'f' },
    ]
    expect(launchDays(entries, now, 1, (project) => project === 'f00d-1')).toEqual([{ day: '2026-01-10', counts: { 'f00d-1': 1, OLD: 2 } }])
  })
})

const entry = (at: string, task: string, sessionId: string, extra: Partial<LaunchEntry> = {}): LaunchEntry => ({
  at,
  project: 'ABC',
  task,
  sessionId,
  ...extra,
})

describe('taskSessions', () => {

  it('lists the sessions of each task newest first with how they were started', () => {
    const list = taskSessions(
      [
        entry('2026-09-27T10:00:00.000Z', 'ABC-1', 's1'),
        entry('2026-09-27T11:00:00.000Z', 'ABC-2', 's2'),
        entry('2026-09-27T17:20:00.000Z', 'ABC-1', 's3', { reason: 'relay', previous: 's1' }),
      ],
      [],
    )
    expect(list).toEqual({
      'ABC-1': [
        { sessionId: 's3', at: '2026-09-27T17:20:00.000Z', how: 'relay', resumed: 0, answers: 0 },
        { sessionId: 's1', at: '2026-09-27T10:00:00.000Z', how: 'launch', resumed: 0, answers: 0, replaced: { at: '2026-09-27T17:20:00.000Z', how: 'relay' } },
      ],
      'ABC-2': [{ sessionId: 's2', at: '2026-09-27T11:00:00.000Z', how: 'launch', resumed: 0, answers: 0 }],
    })
  })

  it('carries the cause of a new session with a handoff to its row and to the row it replaced', () => {
    const list = taskSessions(
      [
        entry('2026-09-27T10:00:00.000Z', 'ABC-1', 's1'),
        entry('2026-09-27T11:00:00.000Z', 'ABC-1', 's2', { reason: 'relay', cause: 'returned', previous: 's1' }),
        entry('2026-09-27T12:00:00.000Z', 'ABC-1', 's3', { reason: 'review', cause: 'review', previous: 's2' }),
        entry('2026-09-27T13:00:00.000Z', 'ABC-1', 's4', { reason: 'relay', cause: 'mainFixed', previous: 's3' }),
      ],
      [],
    )['ABC-1']!
    expect(list.map((row) => [row.sessionId, row.how, row.cause, row.replaced?.cause])).toEqual([
      ['s4', 'relay', 'mainFixed', undefined],
      ['s3', 'relay', 'review', 'mainFixed'],
      ['s2', 'relay', 'returned', 'review'],
      ['s1', 'launch', undefined, 'returned'],
    ])
  })

  it('keeps a restart that carried the user\'s message a restart, with the message as its cause', () => {
    const list = taskSessions(
      [
        entry('2026-09-27T10:00:00.000Z', 'ABC-1', 's1'),
        entry('2026-09-27T11:00:00.000Z', 'ABC-1', 's2', { reason: 'restart', cause: 'message', previous: 's1' }),
        entry('2026-09-27T12:00:00.000Z', 'ABC-1', 's3', { reason: 'restart', previous: 's2' }),
      ],
      [],
    )['ABC-1']!
    expect(list.map((row) => [row.sessionId, row.how, row.cause, row.replaced?.how, row.replaced?.cause])).toEqual([
      ['s3', 'restart', undefined, undefined, undefined],
      ['s2', 'restart', 'message', 'restart', undefined],
      ['s1', 'launch', undefined, 'restart', 'message'],
    ])
  })

  it('leaves the cause of an older relay entry unset and a review of the same session a plain launch', () => {
    const list = taskSessions(
      [
        entry('2026-09-27T10:00:00.000Z', 'ABC-1', 's1', { reason: 'review' }),
        entry('2026-09-27T11:00:00.000Z', 'ABC-1', 's2', { reason: 'relay', previous: 's1' }),
      ],
      [],
    )['ABC-1']!
    expect(list.map((row) => [row.sessionId, row.how, row.cause])).toEqual([
      ['s2', 'relay', undefined],
      ['s1', 'launch', undefined],
    ])
  })

  it('counts a warm resume on the session it continued instead of listing it twice', () => {
    const list = taskSessions(
      [entry('2026-09-27T10:00:00.000Z', 'ABC-1', 's1'), entry('2026-09-27T15:00:00.000Z', 'ABC-1', 's1', { reason: 'resume', previous: 's1' })],
      [],
    )
    expect(list['ABC-1']).toEqual([{ sessionId: 's1', at: '2026-09-27T10:00:00.000Z', how: 'launch', resumed: 1, answers: 0 }])
  })

  it('counts the user\'s answers to a session apart from resumes after the limit', () => {
    const list = taskSessions(
      [
        entry('2026-09-27T10:00:00.000Z', 'ABC-1', 's1'),
        entry('2026-09-27T11:00:00.000Z', 'ABC-1', 's1', { reason: 'answer', previous: 's1' }),
        entry('2026-09-27T12:00:00.000Z', 'ABC-1', 's1', { reason: 'answer', previous: 's1' }),
      ],
      [],
    )
    expect(list['ABC-1']).toEqual([
      { sessionId: 's1', at: '2026-09-27T10:00:00.000Z', how: 'launch', resumed: 0, answers: 2, answeredAt: '2026-09-27T12:00:00.000Z' },
    ])
  })

  it('counts an approved call as an answer but keeps the moment of the last answer that resumed the session (BTN-2131)', () => {
    const list = taskSessions(
      [
        entry('2026-09-27T10:00:00.000Z', 'ABC-1', 's1'),
        entry('2026-09-27T11:00:00.000Z', 'ABC-1', 's1', { reason: 'answer', previous: 's1' }),
        entry('2026-09-27T12:00:00.000Z', 'ABC-1', 's1', { reason: 'answer', approval: true, previous: 's1' }),
      ],
      [],
    )
    expect(list['ABC-1']![0]).toMatchObject({ answers: 2, answeredAt: '2026-09-27T11:00:00.000Z' })
  })

  it('names the account of each session as of its start', () => {
    const list = taskSessions(
      [entry('2026-09-27T10:00:00.000Z', 'ABC-1', 's1'), entry('2026-09-27T11:00:00.000Z', 'ABC-1', 's2')],
      [{ task: 'ABC-1', sessionId: 's9', startedAt: '2026-09-27T12:00:00.000Z' }],
      (sessionId, at) => (sessionId === 's2' ? null : `${sessionId}@example.com ${at}`),
    )
    expect(list['ABC-1']?.map((row) => [row.sessionId, row.account])).toEqual([
      ['s9', 's9@example.com 2026-09-27T12:00:00.000Z'],
      ['s2', null],
      ['s1', 's1@example.com 2026-09-27T10:00:00.000Z'],
    ])
  })

  it('names the agent of each session, an ended one too, when it is known (BTN-1341)', () => {
    const list = taskSessions(
      [entry('2026-09-27T10:00:00.000Z', 'ABC-1', 's1'), entry('2026-09-27T11:00:00.000Z', 'ABC-1', 's2')],
      [],
      undefined,
      undefined,
      (sessionId) => (sessionId === 's1' ? 'codex' : null),
    )
    expect(list['ABC-1']?.map((row) => [row.sessionId, row.agent])).toEqual([
      ['s2', undefined],
      ['s1', 'codex'],
    ])
  })

  it('keeps the machine each session started on (BTN-993)', () => {
    const list = taskSessions(
      [
        entry('2026-09-27T10:00:00.000Z', 'ABC-1', 's1', { machine: 'pc' }),
        entry('2026-09-27T10:30:00.000Z', 'ABC-1', 's1', { reason: 'resume', machine: 'pc' }),
        entry('2026-09-27T11:00:00.000Z', 'ABC-1', 's2', { reason: 'checkpoint', previous: 's1', machine: 'server' }),
        entry('2026-09-27T12:00:00.000Z', 'ABC-1', 's3', { reason: 'restart', previous: 's2' }),
      ],
      [],
    )
    expect(list['ABC-1']?.map((row) => [row.sessionId, row.machine])).toEqual([
      ['s3', undefined],
      ['s2', 'server'],
      ['s1', 'pc'],
    ])
  })

  it('counts the compactions of each session whose transcript has any', () => {
    const list = taskSessions(
      [entry('2026-09-27T10:00:00.000Z', 'ABC-1', 's1'), entry('2026-09-27T11:00:00.000Z', 'ABC-1', 's2', { reason: 'checkpoint', previous: 's1' })],
      [],
      undefined,
      (sessionId) => (sessionId === 's1' ? 2 : 0),
    )
    expect(list['ABC-1']?.map((row) => [row.sessionId, row.compactions])).toEqual([
      ['s2', undefined],
      ['s1', 2],
    ])
  })

  it('adds a session started by hand that the journal does not know', () => {
    const list = taskSessions([entry('2026-09-27T10:00:00.000Z', 'ABC-1', 's1')], [
      { task: 'ABC-1', sessionId: 's9', startedAt: '2026-09-27T12:00:00.000Z' },
      { task: 'ABC-1', sessionId: 's1', startedAt: '2026-09-27T10:00:01.000Z' },
    ])
    expect(list['ABC-1']?.map((row) => [row.sessionId, row.how])).toEqual([
      ['s9', 'manual'],
      ['s1', 'launch'],
    ])
  })

  it('marks the session the chain let go of and why', () => {
    const list = taskSessions(
      [
        entry('2026-09-27T10:00:00.000Z', 'ABC-1', 's1'),
        entry('2026-09-27T10:30:00.000Z', 'ABC-1', 's1', { reason: 'postpone', blockers: ['ABC-3'] }),
        entry('2026-09-27T11:00:00.000Z', 'ABC-2', 's2', { reason: 'skip' }),
      ],
      [{ task: 'ABC-2', sessionId: 's2', startedAt: '2026-09-27T10:40:00.000Z' }],
    )
    expect(list).toEqual({
      'ABC-1': [
        {
          sessionId: 's1',
          at: '2026-09-27T10:00:00.000Z',
          how: 'launch',
          resumed: 0,
          answers: 0,
          left: { at: '2026-09-27T10:30:00.000Z', reason: 'postpone', blockers: ['ABC-3'] },
        },
      ],
      'ABC-2': [
        {
          sessionId: 's2',
          at: '2026-09-27T10:40:00.000Z',
          how: 'manual',
          resumed: 0,
          answers: 0,
          left: { at: '2026-09-27T11:00:00.000Z', reason: 'skip', blockers: [] },
        },
      ],
    })
  })

  it('lists a restart and marks the session it replaced', () => {
    const list = taskSessions(
      [
        entry('2026-09-27T10:00:00.000Z', 'ABC-1', 's1'),
        entry('2026-09-27T12:00:00.000Z', 'ABC-1', 's2', { reason: 'restart', previous: 's1' }),
      ],
      [],
    )
    expect(list['ABC-1']).toEqual([
      { sessionId: 's2', at: '2026-09-27T12:00:00.000Z', how: 'restart', resumed: 0, answers: 0 },
      { sessionId: 's1', at: '2026-09-27T10:00:00.000Z', how: 'launch', resumed: 0, answers: 0, replaced: { at: '2026-09-27T12:00:00.000Z', how: 'restart' } },
    ])
  })

  it('lists checkpoint handoffs one after another and marks each session that checkpointed', () => {
    const list = taskSessions(
      [
        entry('2026-09-27T10:00:00.000Z', 'ABC-1', 's1'),
        entry('2026-09-27T11:00:00.000Z', 'ABC-1', 's2', { reason: 'checkpoint', previous: 's1' }),
        entry('2026-09-27T12:00:00.000Z', 'ABC-1', 's3', { reason: 'checkpoint', previous: 's2' }),
      ],
      [],
    )
    expect(list['ABC-1']).toEqual([
      { sessionId: 's3', at: '2026-09-27T12:00:00.000Z', how: 'checkpoint', resumed: 0, answers: 0 },
      { sessionId: 's2', at: '2026-09-27T11:00:00.000Z', how: 'checkpoint', resumed: 0, answers: 0, replaced: { at: '2026-09-27T12:00:00.000Z', how: 'checkpoint' } },
      { sessionId: 's1', at: '2026-09-27T10:00:00.000Z', how: 'launch', resumed: 0, answers: 0, replaced: { at: '2026-09-27T11:00:00.000Z', how: 'checkpoint' } },
    ])
  })
})

describe('the stops on a spent allowance (EKR-246)', () => {
  const entry = (minute: number, sessionId: string, more: Partial<LaunchEntry> = {}): LaunchEntry => ({ at: `2026-12-22T15:0${minute}:00.000Z`, project: 'ABC', task: 'ABC-1', sessionId, ...more })
  const stopsOf = (entries: LaunchEntry[], id = 'ABC-1') => Object.fromEntries(taskSessions(entries, [])[id]!.map((row) => [row.sessionId, row.limitStops]))

  it('is no launch, and its session keeps when it was stopped', () => {
    const entries = [entry(0, 'a'), entry(1, 'a', { reason: 'limitStop' })]
    expect(isLaunch(entries[1]!)).toBe(false)
    expect(launchDays(entries, new Date('2026-12-22T15:30:00.000Z'), 1)[0]!.counts).toEqual({ ABC: 1 })
    expect(stopsOf(entries)).toEqual({ a: [{ at: entry(1, 'a').at }] })
    expect(stopsOf([entry(0, 'a')])).toEqual({ a: undefined })
  })

  it('names the session the work went on in: the same one, then a new one', () => {
    const entries = [
      entry(0, 'a'),
      entry(1, 'a', { reason: 'limitStop' }),
      entry(2, 'a', { reason: 'resume', cause: 'limit', previous: 'a' }),
      entry(3, 'a', { reason: 'limitStop' }),
      entry(4, 'b', { reason: 'relay', cause: 'limit', previous: 'a' }),
    ]
    expect(stopsOf(entries)).toEqual({ a: [{ at: entry(1, 'a').at, next: 'a' }, { at: entry(3, 'a').at, next: 'b' }], b: undefined })
  })

  it('goes with the talk into a copy a resume made, whose feed holds the lines before the stop', () => {
    const entries = [entry(0, 'a'), entry(1, 'a', { reason: 'limitStop' }), entry(2, 'copy', { reason: 'resume', cause: 'limit', previous: 'a' })]
    const stop = { at: entry(1, 'a').at, next: 'copy' }
    expect(stopsOf(entries)).toEqual({ a: [stop], copy: [stop] })
  })

  it('stays with the episode of a carry and never begins one', () => {
    const carry = (minute: number, sessionId: string, more: Partial<LaunchEntry> = {}) => entry(minute, sessionId, { task: 'EKR-CARRY', ...more })
    const entries = [carry(0, 'a', { commit: 'abc1234' }), carry(1, 'a', { reason: 'limitStop' }), carry(2, 'b', { reason: 'relay', cause: 'limit', previous: 'a' })]
    expect(stopsOf(entries, 'EKR-CARRY.1')).toEqual({ a: [{ at: carry(1, 'a').at, next: 'b' }], b: undefined })
    expect(fixEpisodes([carry(0, 'a', { commit: 'abc1234' }), carry(1, 'a', { reason: 'carried' }), carry(2, 'a', { reason: 'limitStop' })]).episodes['ABC']).toHaveLength(1)
  })
})

describe('a task given back for another machine (BTN-2513)', () => {
  const entry = (minute: number, sessionId: string, more: Partial<LaunchEntry> = {}): LaunchEntry => ({ at: `2026-12-22T15:0${minute}:00.000Z`, project: 'ABC', task: 'ABC-1', sessionId, ...more })

  it('is no launch, and the session on the new machine is a start of its own, no handover', () => {
    const entries = [entry(0, 'a', { machine: 'server' }), entry(1, 'a', { reason: 'changeMachine', to: ['os:windows'], why: 'the installer' }), entry(2, 'b', { machine: 'pc' })]
    expect(isLaunch(entries[1]!)).toBe(false)
    expect(launchDays(entries, new Date('2026-12-22T15:30:00.000Z'), 1)[0]!.counts).toEqual({ ABC: 2 })
    expect(taskSessions(entries, [])['ABC-1']!.map((row) => [row.sessionId, row.how, row.resumed])).toEqual([['b', 'launch', 0], ['a', 'launch', 0]])
  })
})

describe('sessionLaunchMachine', () => {
  const entry = (sessionId: string, task: string, over: Partial<LaunchEntry> = {}): LaunchEntry => ({ at: '2026-11-27T10:00:00Z', project: 'p', task, sessionId, ...over })

  it('is the machine its own entry names', () => {
    expect(sessionLaunchMachine([entry('s1', 'ABC-1', { machine: 'pc' })], 's1')).toBe('pc')
  })

  it('is the machine of the task’s other entries for an entry a machine’s move wrote without one (BTN-1800)', () => {
    const journal = [entry('s1', 'ABC-1', { machine: 'pc' }), entry('s2', 'ABC-1', { reason: 'checkpoint', previous: 's1' }), entry('s3', 'ABC-2', { machine: 'server' })]
    expect(sessionLaunchMachine(journal, 's2')).toBe('pc')
  })

  it('is the newest of them', () => {
    const journal = [entry('s1', 'ABC-1', { machine: 'old' }), entry('s2', 'ABC-1', { machine: 'pc' }), entry('s3', 'ABC-1', { reason: 'checkpoint' })]
    expect(sessionLaunchMachine(journal, 's3')).toBe('pc')
  })

  it('is not known for a session the journal has not, or a task none of whose entries names one', () => {
    expect(sessionLaunchMachine([entry('s1', 'ABC-1', { machine: 'pc' })], 's9')).toBeUndefined()
    expect(sessionLaunchMachine([entry('s1', 'ABC-1'), entry('s2', 'ABC-2', { machine: 'pc' })], 's1')).toBeUndefined()
  })
})

describe('withLaunchMachine', () => {
  const entry: LaunchEntry = { at: '2026-11-27T10:00:00Z', project: 'p', task: 'ABC-1', sessionId: 's2', reason: 'checkpoint' }

  it('names the sending machine in a move’s entry without one (BTN-1800)', () => {
    expect(withLaunchMachine(entry, 'pc')).toEqual({ ...entry, machine: 'pc' })
  })

  it('keeps the machine an entry names, and an entry while the own machine is not known', () => {
    expect(withLaunchMachine({ ...entry, machine: 'pc' }, 'server').machine).toBe('pc')
    expect(withLaunchMachine(entry, '')).toBe(entry)
  })
})

describe('handoffsOf', () => {
  const journal = [
    entry('2026-09-27T10:00:00.000Z', 'ABC-1', 's1'),
    entry('2026-09-27T10:30:00.000Z', 'ABC-2', 'other', { reason: 'checkpoint', previous: 'gone' }),
    entry('2026-09-27T11:00:00.000Z', 'ABC-1', 's2', { reason: 'checkpoint', previous: 's1' }),
    entry('2026-09-27T11:30:00.000Z', 'ABC-1', 's2', { reason: 'resume' }),
    entry('2026-09-27T12:00:00.000Z', 'ABC-1', 's3', { reason: 'relay', previous: 's2' }),
    entry('2026-09-27T12:30:00.000Z', 'ABC-1', 's3', { reason: 'postpone' }),
    entry('2026-09-27T13:00:00.000Z', 'ABC-1', 's4'),
    entry('2026-09-27T14:00:00.000Z', 'ABC-1', 's5', { reason: 'restart', previous: 's4' }),
  ]

  it('counts the handoffs of the task up to the session, whatever started them', () => {
    expect(handoffsOf(journal, 's1')).toEqual({ project: 'ABC', task: 'ABC-1', handoffs: 0 })
    expect(handoffsOf(journal, 's2')).toEqual({ project: 'ABC', task: 'ABC-1', handoffs: 1 })
    expect(handoffsOf(journal, 's3')).toEqual({ project: 'ABC', task: 'ABC-1', handoffs: 2 })
    expect(handoffsOf(journal, 's5')).toEqual({ project: 'ABC', task: 'ABC-1', handoffs: 3 })
  })

  it('does not count a session the chain started anew, nor a warm resume', () => {
    expect(handoffsOf(journal, 's4')).toEqual({ project: 'ABC', task: 'ABC-1', handoffs: 2 })
  })

  it('knows nothing about a session the chain did not start', () => {
    expect(handoffsOf(journal, 'manual')).toBeUndefined()
  })

  it('answers from its index as a pass over the journal would, after an entry is added or the journal replaced in place (BTN-2153)', () => {
    const live = [...journal]
    const ids = ['s1', 's2', 's3', 's4', 's5', 's6', 'other', 'manual']
    const each = () => Object.fromEntries(ids.map((id) => [id, handoffsOf(live, id)]))
    // A copy is a journal never indexed: what a pass over it gives.
    const passed = () => Object.fromEntries(ids.map((id) => [id, handoffsOf([...live], id)]))
    expect(each()).toEqual(passed())

    live.push(entry('2026-09-27T15:00:00.000Z', 'ABC-1', 's6', { reason: 'relay', previous: 's5' }))
    expect(handoffsOf(live, 's6')).toEqual({ project: 'ABC', task: 'ABC-1', handoffs: 4 })
    expect(each()).toEqual(passed())

    // A machine's journal restored from the hub's (`MachineRecords.restore`): the same array and length, other entries.
    live.splice(0, 2, entry('2026-09-28T10:00:00.000Z', 'ABC-7', 's1'), entry('2026-09-28T11:00:00.000Z', 'ABC-7', 's2', { reason: 'relay', previous: 's1' }))
    expect(handoffsOf(live, 's2')).toEqual({ project: 'ABC', task: 'ABC-7', handoffs: 1 })
    expect(each()).toEqual(passed())
  })
})

describe('ranSince', () => {
  const entry = (at: string, task: string, reason?: LaunchEntry['reason']): LaunchEntry => ({
    at,
    project: task.replace(/-\d+$/, ''),
    task,
    sessionId: `${task}-${at}`,
    ...(reason ? { reason } : {}),
  })
  const since = new Date('2026-01-10T00:00:00Z')

  it('lists the tasks of the project the chain started since then, each once, in launch order', () => {
    const entries = [
      entry('2026-01-10T01:00:00Z', 'ABC-2'),
      entry('2026-01-10T02:00:00Z', 'XYZ-1'),
      entry('2026-01-10T03:00:00Z', 'ABC-1'),
      entry('2026-01-10T04:00:00Z', 'ABC-2', 'checkpoint'),
    ]
    expect(ranSince(entries, 'ABC', since)).toEqual(['ABC-2', 'ABC-1'])
  })

  it('leaves out older launches and the releases, which start nothing', () => {
    const entries = [
      entry('2026-01-09T23:59:00Z', 'ABC-1'),
      entry('2026-01-10T01:00:00Z', 'ABC-2', 'postpone'),
      entry('2026-01-10T01:00:00Z', 'ABC-3', 'skip'),
      entry('not a date', 'ABC-4'),
    ]
    expect(ranSince(entries, 'ABC', since)).toEqual([])
  })

  it('leaves out the fix session of main, which is not a task', () => {
    const fix: LaunchEntry = { at: '2026-01-10T02:00:00Z', project: 'ABC', task: 'ABC-FIX', sessionId: 'fix' }
    expect(ranSince([entry('2026-01-10T01:00:00Z', 'ABC-2'), fix], 'ABC', since)).toEqual(['ABC-2'])
  })
})

describe('launchedProjects', () => {
  const entry = (project: string, task: string, reason?: LaunchEntry['reason']): LaunchEntry => ({
    at: '2026-01-10T01:00:00Z',
    project,
    task,
    sessionId: task,
    ...(reason ? { reason } : {}),
  })

  it('names each project the chain started a task of, once', () => {
    expect(launchedProjects([entry('ABC', 'ABC-1'), entry('XYZ', 'XYZ-3'), entry('ABC', 'ABC-2')])).toEqual(['ABC', 'XYZ'])
  })

  it('does not count releases or the fix session of main, which start no task of the tracker', () => {
    expect(launchedProjects([entry('ABC', 'ABC-1', 'skip'), entry('XYZ', 'XYZ-FIX'), entry('OPS', 'OPS-1', 'postpone')])).toEqual([])
  })

  it("names the reader of each task: a feed's tasks lock the feed, not the project (BTN-66)", () => {
    const readerOf = (project: string, task: string) => (task.startsWith('ABCGH-') ? 'feed' : project)
    expect(launchedProjects([entry('ABC', 'ABCGH-1'), entry('XYZ', 'XYZ-3')], readerOf)).toEqual(['feed', 'XYZ'])
  })
})

describe('taskSources', () => {
  const entry = (task: string, fields: Partial<LaunchEntry> = {}): LaunchEntry => ({ at: '2026-01-10T01:00:00Z', project: 'ABC', task, sessionId: task, ...fields })

  it('takes each field from the latest launch that recorded it, and skips tasks no launch recorded a source of', () => {
    const sources = taskSources([
      entry('ABC-1', { profile: 'p1', url: 'https://example.com/old', title: 'Old title' }),
      entry('ABC-2'),
      entry('ABC-1', { url: 'https://example.com/new', title: 'New title' }),
    ])
    expect(sources).toEqual([{ task: 'ABC-1', profile: 'p1', url: 'https://example.com/new', title: 'New title' }])
  })

  it('ignores releases and the outcomes of a fix', () => {
    expect(taskSources([entry('ABC-1', { reason: 'skip', title: 'Skipped' }), entry('ABC-FIX', { reason: 'landed', url: 'https://example.com' })])).toEqual([])
  })
})

describe('fixEpisodes', () => {
  const fix = (at: string, sessionId: string, extra: Partial<LaunchEntry> = {}) => entry(at, 'ABC-FIX', sessionId, extra)

  it('makes each fix an episode of its own, from its launch to its outcome', () => {
    const { episodes } = fixEpisodes([
      fix('2026-10-16T06:30:00.000Z', 'f1', { commit: 'red1' }),
      entry('2026-10-16T06:40:00.000Z', 'ABC-2', 's2'),
      fix('2026-10-16T06:50:00.000Z', 'f2', { reason: 'checkpoint', previous: 'f1' }),
      fix('2026-10-16T07:00:00.000Z', 'f2', { reason: 'landed', commit: 'green1' }),
      fix('2026-10-16T09:00:00.000Z', 'f3', { commit: 'red2' }),
      fix('2026-10-16T09:10:00.000Z', 'f3', { reason: 'dropped' }),
      fix('2026-10-16T10:00:00.000Z', 'f4', { commit: 'red3' }),
    ])
    expect(episodes).toEqual({
      ABC: [
        { id: 'ABC-FIX.1', red: 'red1', at: '2026-10-16T06:30:00.000Z', end: { at: '2026-10-16T07:00:00.000Z', how: 'landed', commit: 'green1' } },
        { id: 'ABC-FIX.2', red: 'red2', at: '2026-10-16T09:00:00.000Z', end: { at: '2026-10-16T09:10:00.000Z', how: 'dropped', commit: null } },
        { id: 'ABC-FIX.3', red: 'red3', at: '2026-10-16T10:00:00.000Z', end: null },
      ],
    })
  })

  it('numbers the carries of a release into the project apart from its fixes (BTN-369)', () => {
    const carry = (at: string, sessionId: string, extra: Partial<LaunchEntry> = {}) => entry(at, 'EKR-CARRY', sessionId, extra)
    const { episodes } = fixEpisodes([
      fix('2026-10-16T06:30:00.000Z', 'f1', { commit: 'red1' }),
      carry('2026-10-16T06:40:00.000Z', 'c1', { commit: 'rel1' }),
      fix('2026-10-16T07:00:00.000Z', 'f1', { reason: 'landed', commit: 'green1' }),
      carry('2026-10-16T08:00:00.000Z', 'c1', { reason: 'carried', commits: 2 }),
      carry('2026-10-16T09:00:00.000Z', 'c2', { commit: 'rel2' }),
    ])
    expect(episodes).toEqual({
      ABC: [
        { id: 'ABC-FIX.1', red: 'red1', at: '2026-10-16T06:30:00.000Z', end: { at: '2026-10-16T07:00:00.000Z', how: 'landed', commit: 'green1' } },
        { id: 'EKR-CARRY.1', red: 'rel1', at: '2026-10-16T06:40:00.000Z', end: { at: '2026-10-16T08:00:00.000Z', how: 'carried', commit: null, commits: 2 } },
        { id: 'EKR-CARRY.2', red: 'rel2', at: '2026-10-16T09:00:00.000Z', end: null },
      ],
    })
  })

  it('keeps a launch of the same red commit in the open episode', () => {
    const { episodes } = fixEpisodes([fix('2026-10-16T06:30:00.000Z', 'f1', { commit: 'red1' }), fix('2026-10-16T06:45:00.000Z', 'f2', { commit: 'red1' })])
    expect(episodes.ABC).toEqual([{ id: 'ABC-FIX.1', red: 'red1', at: '2026-10-16T06:30:00.000Z', end: null }])
  })

  it('closes an episode left without an outcome as lost once another fix starts', () => {
    const { episodes } = fixEpisodes([fix('2026-10-01T06:30:00.000Z', 'old'), fix('2026-10-16T06:30:00.000Z', 'f1', { commit: 'red1' })])
    expect(episodes.ABC).toEqual([
      { id: 'ABC-FIX.1', red: null, at: '2026-10-01T06:30:00.000Z', end: { at: '2026-10-16T06:30:00.000Z', how: 'lost', commit: null } },
      { id: 'ABC-FIX.2', red: 'red1', at: '2026-10-16T06:30:00.000Z', end: null },
    ])
  })
})

describe('taskSessions of the fix of main', () => {
  it('lists the sessions of each episode under its id, a live one by hand under the open episode', () => {
    const list = taskSessions(
      [
        entry('2026-10-16T06:30:00.000Z', 'ABC-FIX', 'f1', { commit: 'red1' }),
        entry('2026-10-16T06:50:00.000Z', 'ABC-FIX', 'f2', { reason: 'checkpoint', previous: 'f1' }),
        entry('2026-10-16T06:55:00.000Z', 'ABC-FIX', 'f2', { reason: 'answer', previous: 'f2' }),
        entry('2026-10-16T07:00:00.000Z', 'ABC-FIX', 'f2', { reason: 'landed', commit: 'green1' }),
        entry('2026-10-16T09:00:00.000Z', 'ABC-FIX', 'f3', { commit: 'red2' }),
      ],
      [{ task: 'ABC-FIX', sessionId: 'f9', startedAt: '2026-10-16T09:30:00.000Z' }],
    )
    expect(list).toEqual({
      'ABC-FIX.1': [
        { sessionId: 'f2', at: '2026-10-16T06:50:00.000Z', how: 'checkpoint', resumed: 0, answers: 1, answeredAt: '2026-10-16T06:55:00.000Z' },
        { sessionId: 'f1', at: '2026-10-16T06:30:00.000Z', how: 'launch', resumed: 0, answers: 0, replaced: { at: '2026-10-16T06:50:00.000Z', how: 'checkpoint' } },
      ],
      'ABC-FIX.2': [
        { sessionId: 'f9', at: '2026-10-16T09:30:00.000Z', how: 'manual', resumed: 0, answers: 0 },
        { sessionId: 'f3', at: '2026-10-16T09:00:00.000Z', how: 'launch', resumed: 0, answers: 0 },
      ],
    })
  })

  it('puts a live fix session the journal does not know into the next episode when none is open', () => {
    const list = taskSessions(
      [entry('2026-10-16T06:30:00.000Z', 'ABC-FIX', 'f1', { commit: 'red1' }), entry('2026-10-16T07:00:00.000Z', 'ABC-FIX', 'f1', { reason: 'dropped' })],
      [{ task: 'ABC-FIX', sessionId: 'f9', startedAt: '2026-10-16T09:30:00.000Z' }],
    )
    expect(Object.keys(list)).toEqual(['ABC-FIX.1', 'ABC-FIX.2'])
  })

  it('leaves a session of the journal in its own episode, one by hand in the open one (EKR-247)', () => {
    const journal = [
      entry('2026-10-16T06:30:00.000Z', 'ABC-CARRY', 'c1', { commit: 'rel1', machine: 'pc' }),
      entry('2026-10-16T07:00:00.000Z', 'ABC-CARRY', 'c1', { reason: 'carried', commits: 2 }),
      entry('2026-10-16T09:00:00.000Z', 'ABC-CARRY', 'c2', { commit: 'rel2', machine: 'srv' }),
    ]
    const live = (sessionId: string, startedAt: string) => ({ task: 'ABC-CARRY', sessionId, startedAt })
    const shown = (list: ReturnType<typeof taskSessions>) =>
      Object.fromEntries(Object.entries(list).map(([id, runs]) => [id, runs.map(({ sessionId, how }) => [sessionId, how])]))

    const old = live('c1', '2026-10-16T06:30:00.000Z')
    expect(shown(taskSessions(journal, [old, live('c2', '2026-10-16T09:00:00.000Z'), live('c9', '2026-10-16T09:30:00.000Z')]))).toEqual({
      'ABC-CARRY.1': [['c1', 'launch']],
      'ABC-CARRY.2': [['c9', 'manual'], ['c2', 'launch']],
    })
    expect(shown(taskSessions(journal.slice(0, 2), [old]))).toEqual({ 'ABC-CARRY.1': [['c1', 'launch']] })
  })

  it('leaves a session by hand in the episode it ended (EKR-247)', () => {
    const list = taskSessions(
      [
        entry('2026-10-16T06:30:00.000Z', 'ABC-FIX', 'f1', { commit: 'red1' }),
        entry('2026-10-16T07:00:00.000Z', 'ABC-FIX', 'f9', { reason: 'landed', commit: 'green1' }),
        entry('2026-10-16T09:00:00.000Z', 'ABC-FIX', 'f2', { commit: 'red2' }),
      ],
      [{ task: 'ABC-FIX', sessionId: 'f9', startedAt: '2026-10-16T06:40:00.000Z' }],
    )
    expect(list['ABC-FIX.1']?.map(({ sessionId, how }) => [sessionId, how])).toEqual([['f9', 'manual'], ['f1', 'launch']])
    expect(list['ABC-FIX.2']?.map(({ sessionId }) => sessionId)).toEqual(['f2'])
  })

  it('puts a session by hand the journal does not know into the episode it started in (EKR-249)', () => {
    const journal = [
      entry('2026-10-16T06:30:00.000Z', 'ABC-FIX', 'f1', { commit: 'red1' }),
      entry('2026-10-16T07:00:00.000Z', 'ABC-FIX', 'f1', { reason: 'landed', commit: 'green1' }),
      entry('2026-10-16T07:10:00.000Z', 'ABC-CARRY', 'c1', { commit: 'rel1' }),
      entry('2026-10-16T09:00:00.000Z', 'ABC-FIX', 'f2', { commit: 'red2' }),
      entry('2026-10-16T10:00:00.000Z', 'ABC-FIX', 'f3', { commit: 'red3' }),
    ]
    const rowOf = (entries: typeof journal, startedAt: string) => {
      const list = taskSessions(entries, [{ task: 'ABC-FIX', sessionId: 'f9', startedAt }])
      return Object.keys(list).filter((id) => list[id]!.some(({ sessionId, how }) => sessionId === 'f9' && how === 'manual'))
    }

    expect(rowOf(journal, '2026-10-16T06:40:00.000Z')).toEqual(['ABC-FIX.1'])
    expect(rowOf(journal.slice(0, 3), '2026-10-16T06:40:00.000Z')).toEqual(['ABC-FIX.1'])
    // Started between two episodes, it was shown in the one to come and stays there.
    expect(rowOf(journal, '2026-10-16T07:30:00.000Z')).toEqual(['ABC-FIX.2'])
    // The second one was lost: the launch for another commit ended it.
    expect(rowOf(journal, '2026-10-16T09:30:00.000Z')).toEqual(['ABC-FIX.2'])
    expect(rowOf(journal, '2026-10-16T10:30:00.000Z')).toEqual(['ABC-FIX.3'])
  })

  it('does not count the outcome of a fix as a launch nor a handoff', () => {
    const journal = [
      entry('2026-10-16T06:30:00.000Z', 'ABC-FIX', 'f1', { commit: 'red1' }),
      entry('2026-10-16T07:00:00.000Z', 'ABC-FIX', 'f1', { reason: 'landed', commit: 'green1' }),
    ]
    expect(launchDays(journal, new Date('2026-10-16T12:00:00.000Z'), 1)[0]?.counts).toEqual({ ABC: 1 })
    expect(handoffsOf(journal, 'f1')).toEqual({ project: 'ABC', task: 'ABC-FIX', handoffs: 0 })
  })
})
