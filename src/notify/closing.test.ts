import { describe, expect, it } from 'vitest'
import { closingOf, eventTag, type PushedRecord } from './closing.js'

const record = (fields: Partial<PushedRecord>): PushedRecord => ({ channel: 'c1', key: 'ask|p1|SHOP-1|q1', title: 'P1 · SHOP-1', path: '/p/p1#SHOP-1', at: '2026-12-08T10:00:00.000Z', ask: null, action: null, ...fields })
const session = (task: string, ask: string | null) => ({ task, sessionId: `s-${task}`, asking: ask !== null, ask: ask === null ? null : ({ id: ask, questions: [] } as never) })

describe('eventTag', () => {
  it('is 32 characters of base64url, the same for the same key', () => {
    const tag = eventTag('ask|0b0f6c3e-1111-4222-8333-944455556666|SHOP-142|toolu_01ABC')
    expect(tag).toMatch(/^[A-Za-z0-9_-]{32}$/)
    expect(eventTag('ask|0b0f6c3e-1111-4222-8333-944455556666|SHOP-142|toolu_01ABC')).toBe(tag)
    expect(eventTag('ask|0b0f6c3e-1111-4222-8333-944455556666|SHOP-142|toolu_01ABD')).not.toBe(tag)
  })
})

describe('closingOf', () => {
  const issued = () => true
  it('leaves a question its session still waits on, answered once it asks something else or nothing', () => {
    const asked = record({ ask: { subject: 'SHOP-1', ask: 'q1' } })
    expect(closingOf(asked, [session('SHOP-1', 'q1')], new Set(['SHOP-1']), issued)).toBeNull()
    expect(closingOf(asked, [session('SHOP-1', 'q2')], new Set(['SHOP-1']), issued)).toBe('answered')
    expect(closingOf(asked, [session('SHOP-1', null)], new Set(['SHOP-1']), issued)).toBe('answered')
  })

  it('closes a question whose session left the state, but not one whose session was not seen since the start', () => {
    const asked = record({ ask: { subject: 'chat-1', ask: 'q1' } })
    expect(closingOf(asked, [], new Set(['chat-1']), issued)).toBe('closed')
    expect(closingOf(asked, [], new Set(), issued)).toBeNull()
    expect(closingOf(asked, [session('other', 'q9')], new Set(['other']), issued)).toBeNull()
  })

  it('takes a question of an ask not known as open while its session asks anything', () => {
    const asked = record({ ask: { subject: 'SHOP-1', ask: null } })
    expect(closingOf(asked, [session('SHOP-1', 'q7')], new Set(['SHOP-1']), issued)).toBeNull()
    expect(closingOf(asked, [session('SHOP-1', null)], new Set(['SHOP-1']), issued)).toBe('answered')
  })

  it('closes a switch once its action is gone', () => {
    const offered = record({ key: 'limitSwitch|p1|p1', action: 'a1' })
    expect(closingOf(offered, [], new Set(), () => true)).toBeNull()
    expect(closingOf(offered, [], new Set(), () => false)).toBe('closed')
  })
})
