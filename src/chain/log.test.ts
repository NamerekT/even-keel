import { describe, expect, it } from 'vitest'
import { launchLine } from './log.js'

const at = '2026-09-26T12:00:00.000Z'

describe('launchLine', () => {
  it('tells a start', () => {
    expect(launchLine({ at, project: 'ABC', task: 'ABC-1', sessionId: 'new-session' })).toBe('chain: ABC-1 started in the session new-session')
  })

  it('tells a handover and what caused it', () => {
    const entry = { at, project: 'ABC', task: 'ABC-1', sessionId: 'new-session', reason: 'checkpoint' as const, previous: 'old-session' }
    expect(launchLine(entry)).toBe('chain: ABC-1 handed over by checkpoint from the session old-session to new-session')
  })

  it('names no session before an entry that has none', () => {
    expect(launchLine({ at, project: 'ABC', task: 'ABC-1', sessionId: 'old-session', reason: 'review' })).toBe('chain: ABC-1 goes on by review in the session old-session')
  })

  it('tells a pull request opened on the session\'s mark apart from a launch (BTN-863)', () => {
    expect(launchLine({ at, project: 'ABC', task: 'ABC-1', sessionId: 'old-session', reason: 'opened' })).toBe('chain: ABC-1 is out for review from the session old-session')
  })

  it('tells a stop on a spent allowance apart from a launch (EKR-246)', () => {
    expect(launchLine({ at, project: 'ABC', task: 'ABC-1', sessionId: 'old-session', reason: 'limitStop' })).toBe('chain: ABC-1 waits for its limit, Even Keel stopped the session old-session')
  })

  it('tells a task given back for another machine apart from a launch (BTN-2513)', () => {
    expect(launchLine({ at, project: 'ABC', task: 'ABC-1', sessionId: 'old-session', reason: 'changeMachine', to: ['os:windows'], why: 'the installer' })).toBe(
      'chain: ABC-1 goes to os:windows, its session old-session asked for it',
    )
  })

  it('tells a release and the blockers behind a postpone', () => {
    expect(launchLine({ at, project: 'ABC', task: 'ABC-1', sessionId: 'old-session', reason: 'skip' })).toBe(
      'chain: ABC-1 released (skip), its session old-session is left as it is',
    )
    expect(launchLine({ at, project: 'ABC', task: 'ABC-1', sessionId: 'old-session', reason: 'skip', unanswered: true })).toBe(
      'chain: ABC-1 released (skip, unanswered in unattended mode), its session old-session is left as it is',
    )
    expect(launchLine({ at, project: 'ABC', task: 'ABC-1', sessionId: 'old-session', reason: 'postpone', blockers: ['ABC-2', 'ABC-3'] })).toBe(
      'chain: ABC-1 released (postpone, blocked by ABC-2, ABC-3), its session old-session is left as it is',
    )
  })

  it('tells how a fix of main ended', () => {
    expect(launchLine({ at, project: 'ABC', task: 'ABC-FIX', sessionId: 'fix', reason: 'landed', commit: 'cccccccccc' })).toBe(
      'chain: ABC-FIX landed, main is at ccccccc',
    )
    expect(launchLine({ at, project: 'ABC', task: 'ABC-FIX', sessionId: 'fix', reason: 'dropped' })).toBe('chain: ABC-FIX dropped, main stays as it was')
    expect(launchLine({ at, project: 'ABC', task: 'ABC-FIX', sessionId: 'fix', reason: 'unneeded', commit: 'bbbbbbbbbb' })).toBe(
      'chain: ABC-FIX found nothing to fix, main is green at bbbbbbb',
    )
  })
})
