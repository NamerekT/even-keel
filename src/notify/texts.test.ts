import { describe, expect, it } from 'vitest'
import { notice } from '../notice/notice.js'
import type { NotifyEvent } from './classify.js'
import { eventPath, messageText } from './texts.js'

const event = (fields: Partial<NotifyEvent>): NotifyEvent => ({
  kind: 'chainHeld',
  key: 'k',
  project: null,
  task: null,
  notice: notice('eventLog.chainHeld', { project: 'p1' }),
  question: null,
  action: null,
  at: '2026-12-08T10:00:00.000Z',
  ...fields,
})

describe('eventPath', () => {
  it('leads a question to the task chat, a task to its card, a project to its page', () => {
    expect(eventPath(event({ kind: 'ask', project: 'a b', task: 'SHOP-142' }))).toBe('/p/a%20b#SHOP-142')
    expect(eventPath(event({ kind: 'red', project: 'p1', task: 'SHOP-1' }))).toBe('/p/p1?task=SHOP-1')
    expect(eventPath(event({ kind: 'chainHeld', project: 'p1' }))).toBe('/p/p1')
    expect(eventPath(event({ kind: 'push', project: 'p1', task: 'SHOP-142' }))).toBe('/p/p1#SHOP-142')
  })

  it('leads the accounts events to the accounts and the rest to home', () => {
    expect(eventPath(event({ kind: 'limitSwitch', project: 'p1' }))).toBe('/accounts')
    expect(eventPath(event({ kind: 'signInEnds' }))).toBe('/accounts')
    expect(eventPath(event({ kind: 'update' }))).toBe('/')
  })
})

describe('messageText', () => {
  const push = event({ kind: 'push', project: 'p1', task: 'SHOP-1', notice: notice('eventLog.push', { task: 'SHOP-1', text: 'Tests are green' }) })
  const label = () => 'Shop'

  it("gives a session's push its own text as the body (BTN-2053)", () => {
    expect(messageText(push, 'full', 'en', label)).toEqual({ title: 'Shop · SHOP-1', body: 'Tests are green' })
  })

  it('hides the text of a push behind the preview', () => {
    expect(messageText(push, 'event', 'ru', label)).toEqual({ title: 'Shop', body: 'Сессия просит внимания' })
    expect(messageText(push, 'none', 'en', label).body).toBe('Even Keel waits for you')
  })
})
