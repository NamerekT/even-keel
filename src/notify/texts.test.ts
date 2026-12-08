import { describe, expect, it } from 'vitest'
import { notice } from '../notice/notice.js'
import type { NotifyEvent } from './classify.js'
import { eventPath } from './texts.js'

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
  })

  it('leads the accounts events to the accounts and the rest to home', () => {
    expect(eventPath(event({ kind: 'limitSwitch', project: 'p1' }))).toBe('/accounts')
    expect(eventPath(event({ kind: 'signInEnds' }))).toBe('/accounts')
    expect(eventPath(event({ kind: 'update' }))).toBe('/')
  })
})
