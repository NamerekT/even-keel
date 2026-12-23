import { describe, expect, it } from 'vitest'
import type { LimitStop, TaskSession } from '../../../src/chain/launches.js'
import type { LimitHold } from '../../../src/chain/relay.js'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import { limitStops, withLimitStops, type LimitStopMark } from './limitStops.js'
import { feedEntries } from './toolGroups.js'

const RESET = '2026-01-01T15:00:00.000Z'
const run = (sessionId: string, stops?: LimitStop[]): TaskSession => ({
  sessionId, at: '2026-01-01T09:00:00.000Z', how: 'launch', resumed: 0, answers: 0, ...(stops !== undefined && { limitStops: stops }),
})
const hold = (sessionId: string, over: Partial<LimitHold> = {}): LimitHold => ({
  at: '2026-01-01T10:00:00.000Z', account: 'example', resetsAt: RESET, lastReplyAt: null, then: 'relay', acted: null,
  overage: { session: { sessionId } as NonNullable<LimitHold['overage']>['session'], stopped: true },
  ...over,
})
const at = '2026-01-01T10:00:00.000Z'

describe('limitStops', () => {
  it('tells what the task waits for while the stopped session is held', () => {
    expect(limitStops([run('a', [{ at }])], 'a', hold('a'))).toEqual([{ at, next: null, wait: { until: RESET } }])
    expect(limitStops([run('a', [{ at }])], 'a', hold('a', { resetsAt: null }))).toEqual([{ at, next: null, wait: { until: null } }])
  })

  it('names the session the work went on in, but not the same one after a resume in place', () => {
    expect(limitStops([run('b'), run('a', [{ at, next: 'b' }])], 'a', null)).toEqual([{ at, next: 'b', wait: null }])
    expect(limitStops([run('a', [{ at, next: 'a' }])], 'a', null)).toEqual([{ at, next: null, wait: null }])
  })

  it('keeps the bare fact once the hold is gone, acted on or of another session', () => {
    const bare = [{ at, next: null, wait: null }]
    const runs = [run('a', [{ at }])]
    expect(limitStops(runs, 'a', null)).toEqual(bare)
    expect(limitStops(runs, 'a', hold('a', { acted: 'relay' }))).toEqual(bare)
    expect(limitStops(runs, 'a', hold('b'))).toEqual(bare)
    expect(limitStops(runs, 'a', hold('a', { overage: undefined }))).toEqual(bare)
  })

  it('lets only the last stop wait', () => {
    const later = '2026-01-01T12:00:00.000Z'
    expect(limitStops([run('a', [{ at, next: 'a' }, { at: later }])], 'a', hold('a'))).toEqual([
      { at, next: null, wait: null },
      { at: later, next: null, wait: { until: RESET } },
    ])
  })

  it('has nothing to say of a session never stopped or not of the task', () => {
    expect(limitStops([run('a')], 'a', hold('a'))).toEqual([])
    expect(limitStops([run('a', [{ at }])], 'b', null)).toEqual([])
    expect(limitStops(undefined, 'a', null)).toEqual([])
  })
})

describe('withLimitStops', () => {
  const line = (time: string, kind: FeedLine['kind'] = 'text'): FeedLine => ({ at: time, kind, text: 'x' })
  const stop: LimitStopMark = { at, next: null, wait: null }
  const kinds = (lines: FeedLine[]) => withLimitStops(feedEntries(lines), [stop]).map((entry) => entry.kind)

  it('puts the stop where the feed breaks off, before the pause and the lines that came after', () => {
    expect(kinds([line('2026-01-01T09:59:00.000Z')])).toEqual(['line', 'limitStop'])
    expect(kinds([line('2026-01-01T09:59:00.000Z', 'tool'), line('2026-01-01T15:01:00.000Z', 'prompt')])).toEqual(['tools', 'limitStop', 'gap', 'line'])
  })

  it('passes over a line without a time', () => {
    expect(kinds([line('2026-01-01T09:59:00.000Z'), line('')])).toEqual(['line', 'line', 'limitStop'])
  })

  it('gives the same entries back without a stop', () => {
    const entries = feedEntries([line(at)])
    expect(withLimitStops(entries, [])).toBe(entries)
  })
})
