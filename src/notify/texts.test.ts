import { describe, expect, it } from 'vitest'
import { notice } from '../notice/notice.js'
import type { NotifyEvent } from './classify.js'
import { eventPath, messageText, sourceOf } from './texts.js'

const event = (fields: Partial<NotifyEvent>): NotifyEvent => ({
  kind: 'chainHeld',
  key: 'k',
  project: null,
  task: null,
  chat: null,
  notice: notice('eventLog.chainHeld', { project: 'p1' }),
  question: null,
  action: null,
  at: '2026-12-08T10:00:00.000Z',
  ...fields,
})
const chat = 'chat-1b425b210792'
const label = (project: string) => (project === 'p1' ? 'Demo' : project)

describe('eventPath', () => {
  it('leads a question to the task chat, a task to its card, a project to its page', () => {
    expect(eventPath(event({ kind: 'ask', project: 'a b', task: 'SHOP-142' }))).toBe('/p/a%20b#SHOP-142')
    expect(eventPath(event({ kind: 'red', project: 'p1', task: 'SHOP-1' }))).toBe('/p/p1?task=SHOP-1')
    expect(eventPath(event({ kind: 'chainHeld', project: 'p1' }))).toBe('/p/p1')
    expect(eventPath(event({ kind: 'push', project: 'p1', task: 'SHOP-142' }))).toBe('/p/p1#SHOP-142')
  })

  it('leads a project chat’s question to that chat over its project', () => {
    expect(eventPath(event({ kind: 'ask', project: 'p1', chat: { id: chat, name: 'Review' } }))).toBe(`/p/p1#${chat}`)
  })

  it('leads the accounts events to the accounts and the rest to home', () => {
    expect(eventPath(event({ kind: 'limitSwitch', project: 'p1' }))).toBe('/accounts')
    expect(eventPath(event({ kind: 'signInEnds' }))).toBe('/accounts')
    expect(eventPath(event({ kind: 'update' }))).toBe('/')
  })
})

describe('messageText', () => {
  const push = event({ kind: 'push', project: 'p1', task: 'SHOP-1', notice: notice('eventLog.push', { task: 'SHOP-1', text: 'Tests are green' }) })

  it("gives a session's push its own text as the body (BTN-2053)", () => {
    expect(messageText(push, 'full', 'en', label)).toEqual({ title: 'Demo · SHOP-1', body: 'Tests are green' })
  })

  it('hides the text of a push behind the preview', () => {
    expect(messageText(push, 'event', 'ru', label)).toEqual({ title: 'Demo', body: 'Сессия просит внимания' })
    expect(messageText(push, 'none', 'en', label).body).toBe('Even Keel waits for you')
  })

  it('says that a task unattended mode skipped is skipped (BTN-2139)', () => {
    const skipped = event({ kind: 'ask', project: 'p1', task: 'SHOP-1', notice: notice('eventLog.skipped', { task: 'SHOP-1', session: 's1', text: 'Which way?' }), question: 'Which way?' })
    expect(messageText(skipped, 'full', 'en', label).body).toBe('The task is skipped, its session waits for your answer: Which way?')
    expect(messageText(skipped, 'event', 'ru', label).body).toBe('Задача пропущена, сессия ждёт ответа')
  })

  it('names a project chat by its name, or as a chat while it has none, never by its id', () => {
    const asked = (name: string | null) => event({ kind: 'ask', project: 'p1', chat: { id: chat, name }, question: 'Which way?' })
    expect(messageText(asked('Review the log'), 'full', 'en', label)).toEqual({ title: 'Demo · Review the log', body: 'A session waits for your answer: Which way?' })
    expect(messageText(asked(null), 'full', 'en', label).title).toBe('Demo · Chat')
    expect(messageText(asked(null), 'full', 'ru', label).title).toBe('Demo · Чат')
    expect(messageText(event({ kind: 'ask', project: 'p1', task: 'SHOP-1' }), 'full', 'en', label).title).toBe('Demo · SHOP-1')
  })
})

describe('sourceOf', () => {
  it('gives a chat’s question its chat and no task', () => {
    expect(sourceOf(event({ kind: 'ask', project: 'p1', chat: { id: chat, name: 'Review' } }), label)).toEqual({
      event: 'ask',
      project: { id: 'p1', name: 'Demo' },
      task: null,
      chat: { id: chat, name: 'Review' },
    })
    expect(sourceOf(event({ kind: 'ask', project: 'p1', task: 'SHOP-1' }), label).chat).toBeNull()
  })
})
