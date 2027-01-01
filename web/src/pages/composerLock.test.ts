import { describe, expect, it } from 'vitest'
import { lampOf } from '../../../src/sessions/agents.js'
import { t } from '../i18n/index.js'
import { lockReason } from './composerLock.js'

const stopped = { lamp: 'error' as const, waitingFor: null, asking: false, ask: null }

describe('lockReason', () => {
  it('allows a reply after a turn ended on an API error', () => {
    expect(lockReason(stopped, false)).toBeNull()
  })

  it('keeps a turn that is still retrying locked', () => {
    expect(lockReason({ ...stopped, lamp: 'working' }, false)).toBe(t.session.chat.working)
  })

  it('takes a message to a session asleep until its own alarm (BTN-2462)', () => {
    expect(lockReason({ ...stopped, lamp: 'working', wake: { at: '2026-12-25T16:51:00.000Z' } }, false)).toBeNull()
  })

  it.each(['background', 'sdk'])('uses the turn status after a Claude %s API error', (kind) => {
    const agent = { kind, pid: 123, cwd: 'C:/repos/example', sessionId: 'example', startedAt: Date.now() }
    const idle = lampOf({ ...agent, status: 'idle' }, 'error')
    const busy = lampOf({ ...agent, status: 'busy' }, 'error')
    expect(idle).toBe('error')
    expect(lockReason({ ...stopped, lamp: idle }, false)).toBeNull()
    expect(busy).toBe('working')
    expect(lockReason({ ...stopped, lamp: busy }, false)).toBe(t.session.chat.working)
  })

  it('keeps the task locked while a fix leads the chain, even after an API error', () => {
    expect(lockReason(stopped, true)).toBe(t.session.chat.aside)
  })

  it('keeps an unanswered CLI dialog locked, even with an API error', () => {
    expect(lockReason({ ...stopped, waitingFor: 'permission' }, false)).toBe(t.session.chat.dialog('permission'))
  })

  it('names "New session" and "Skip" too at a permission dialog with no question on the page, where the task has them (BTN-2772)', () => {
    const left = { ...stopped, lamp: 'waiting' as const, waitingFor: 'permission prompt' }
    expect(lockReason(left, false, false, true)).toBe(t.session.chat.leftDialog('permission prompt'))
    expect(lockReason(left, false)).toBe(t.session.chat.dialog('permission prompt'))
  })

  it('allows an explicit question to be answered', () => {
    expect(lockReason({ ...stopped, waitingFor: 'input needed', asking: true }, false)).toBeNull()
  })

  it('allows a reply to a waiting session', () => {
    expect(lockReason({ ...stopped, lamp: 'waiting' }, false)).toBeNull()
  })

  it.each(['finished', 'limit'] as const)('keeps a %s session locked', (lamp) => {
    expect(lockReason({ ...stopped, lamp }, false)).toBe(t.session.chat[lamp])
  })

  it('says of a session Even Keel stopped on the limit that it goes on, not that it is over (EKR-246)', () => {
    expect(lockReason({ ...stopped, lamp: 'finished' }, false, true)).toBe(t.session.chat.limit)
    expect(lockReason({ ...stopped, lamp: 'working' }, false, true)).toBe(t.session.chat.working)
  })
})
