import { describe, expect, it } from 'vitest'
import { notice } from '../notice/notice.js'
import type { NotifyEvent } from './classify.js'
import { digestText, eventPath, messageText, sourceOf } from './texts.js'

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
    // The sign-in of the very account that ends (BTN-2599).
    const ends = notice('eventLog.signInEnds', { key: 'Work', at: '2026-12-10T00:00:00Z', agent: 'claude', folder: 'work' })
    expect(eventPath(event({ kind: 'signInEnds', notice: ends }))).toBe('/accounts?signAgent=claude&signOn=hub&signFolder=work')
    expect(eventPath(event({ kind: 'update' }))).toBe('/')
  })

  it("names the machine of its folder's ending sign-in and opens it there (BTN-2602)", () => {
    const ends = event({ kind: 'signInEnds', notice: notice('eventLog.signInEnds', { key: 'Work', at: '2026-12-10T00:00:00Z', agent: 'claude', folder: 'work', on: 'm1', machine: 'Build box' }) })
    expect(eventPath(ends)).toBe('/accounts?signAgent=claude&signOn=m1&signFolder=work')
    expect(messageText(ends, 'full', 'en', label).body).toBe('A sign-in ends soon: Work on Build box, until 2026-12-10')
    expect(messageText(ends, 'full', 'ru', label).body).toBe('Вход в аккаунт скоро истечёт: Work на машине Build box, до 2026-12-10')
  })

  it("says a sign-in of the hub's own folder with no machine", () => {
    const ends = event({ kind: 'signInEnds', notice: notice('eventLog.signInEnds', { key: 'Work', at: '2026-12-10T00:00:00Z', agent: 'claude', folder: 'work' }) })
    expect(messageText(ends, 'full', 'en', label).body).toBe('A sign-in ends soon: Work, until 2026-12-10')
  })
})

describe('messageText', () => {
  const push = event({ kind: 'push', project: 'p1', task: 'SHOP-1', notice: notice('eventLog.push', { task: 'SHOP-1', text: 'Tests are green' }) })

  it("gives a session's push its own text as the body (BTN-2053)", () => {
    expect(messageText(push, 'full', 'en', label)).toEqual({ title: 'SHOP-1', body: 'Tests are green' })
  })

  it('titles a task by its number alone, and tells apart two projects of one key (BTN-2731)', () => {
    const task = event({ kind: 'ask', project: 'p1', task: 'SHOP-1' })
    expect(messageText(task, 'full', 'en', () => 'SHOP').title).toBe('SHOP-1')
    expect(messageText(task, 'full', 'en', () => 'SHOP (Old (web) shop)').title).toBe('SHOP-1 (Old (web) shop)')
  })

  it('titles an event with neither a task nor a chat by its project', () => {
    expect(messageText(event({ kind: 'chainHeld', project: 'p1' }), 'full', 'en', label).title).toBe('Demo')
    expect(messageText(event({ kind: 'update' }), 'full', 'en', label).title).toBe('Even Keel')
  })

  it('says a session stopped on an error, never that it waits for an answer (BTN-2731)', () => {
    const stopped = (code: 'eventLog.waits' | 'eventLog.skipped', failed: boolean) =>
      event({ kind: 'ask', project: 'p1', task: 'SHOP-1', notice: notice(code, { task: 'SHOP-1', session: 's1', at: '2026-12-08T09:59:00.000Z', text: 'Forbidden', ...(failed && { failed }) }), question: 'Forbidden' })
    expect(messageText(stopped('eventLog.waits', false), 'full', 'en', label).body).toBe('A session waits for your answer: Forbidden')
    expect(messageText(stopped('eventLog.waits', true), 'full', 'en', label).body).toBe('The session stopped on an error: Forbidden')
    expect(messageText(stopped('eventLog.waits', true), 'full', 'ru', label).body).toBe('Сессия остановилась с ошибкой: Forbidden')
    expect(messageText(stopped('eventLog.skipped', true), 'full', 'en', label).body).toBe('The task is skipped, its session stopped on an error: Forbidden')
    expect(messageText(stopped('eventLog.skipped', true), 'event', 'ru', label).body).toBe('Задача пропущена, сессия остановилась с ошибкой')
    expect(digestText([stopped('eventLog.waits', true)], 'full', 'en', label).body).toBe('SHOP-1: The session stopped on an error: Forbidden')
  })

  it('hides the text of a push behind the preview', () => {
    expect(messageText(push, 'event', 'ru', label)).toEqual({ title: 'Demo', body: 'Сессия просит внимания' })
    expect(messageText(push, 'none', 'en', label).body).toBe('Even Keel waits for you')
  })

  it('names the secrets a session waits for only when a notification says everything (BTN-2859)', () => {
    const waits = event({ kind: 'ask', project: 'p1', task: 'SHOP-1', notice: notice('eventLog.secret', { task: 'SHOP-1', secret: 'mail-password, api-key' }) })
    expect(messageText(waits, 'full', 'en', label).body).toBe('A session waits for a secret: mail-password, api-key')
    expect(messageText(waits, 'full', 'ru', label).body).toBe('Сессия ждёт секрет: mail-password, api-key')
    expect(messageText(waits, 'event', 'en', label).body).toBe('A session waits for a secret')
    expect(messageText(waits, 'event', 'ru', label).body).toBe('Сессия ждёт секрет')
    expect(messageText(waits, 'none', 'en', label).body).toBe('Even Keel waits for you')
  })

  it("says that a session's browser waits for a permission (BTN-2859)", () => {
    const waits = event({ kind: 'ask', project: 'p1', task: 'SHOP-1', notice: notice('eventLog.consent', { task: 'SHOP-1', id: 'c1', kind: 'press', site: 'example.com', label: 'Pay' }) })
    for (const preview of ['full', 'event'] as const) {
      expect(messageText(waits, preview, 'en', label).body).toBe("A session's browser waits for your permission")
      expect(messageText(waits, preview, 'ru', label).body).toBe('Браузер сессии ждёт разрешения')
    }
  })

  it('says that a task unattended mode skipped is skipped (BTN-2139)', () => {
    const skipped = event({ kind: 'ask', project: 'p1', task: 'SHOP-1', notice: notice('eventLog.skipped', { task: 'SHOP-1', session: 's1', text: 'Which way?' }), question: 'Which way?' })
    expect(messageText(skipped, 'full', 'en', label).body).toBe('The task is skipped, its session waits for your answer: Which way?')
    expect(messageText(skipped, 'event', 'ru', label).body).toBe('Задача пропущена, сессия ждёт ответа')
  })

  it('names a project chat by its name, or as a chat while it has none, never by its id', () => {
    const asked = (name: string | null) => event({ kind: 'ask', project: 'p1', chat: { id: chat, name }, question: 'Which way?' })
    expect(messageText(asked('Review the log'), 'full', 'en', label)).toEqual({ title: 'Demo: Review the log', body: 'A session waits for your answer: Which way?' })
    expect(messageText(asked(null), 'full', 'en', label).title).toBe('Demo: Chat')
    expect(messageText(asked(null), 'full', 'ru', label).title).toBe('Demo: Чат')
  })

  describe('limit resets that end soon (BTN-981)', () => {
    const jane = { key: 'a', name: 'jane.doe', kind: 'full' as const, used: { span: 'sevenDay' as const, percent: 64 } }
    const john = { key: 'b', name: 'john.doe', kind: 'fable' as const, used: { span: 'model' as const, model: 'Fable', percent: 12 } }
    const ends = (accounts: (typeof jane | typeof john)[], last = false, at = '2026-12-11T07:59:00.000Z') => event({ kind: 'resetEnds', notice: notice('eventLog.resetEnds', { at, last, accounts }) })

    it('says how many burn and when, what is used of each and until when to press', () => {
      expect(messageText(ends([jane, john]), 'full', 'en', label, 'Europe/Berlin')).toEqual({
        title: '2 limit resets burn in 3 days',
        body: 'jane.doe: week 64% used.\njohn.doe: Fable week 12% used.\nUse them before Dec 11, 08:59.',
      })
      expect(messageText(ends([jane], true, '2026-12-09T07:59:00.000Z'), 'full', 'ru', label, 'Europe/Berlin')).toEqual({
        title: 'Сброс лимита сгорит в течение суток',
        body: 'jane.doe: недели потрачено 64%.\nИспользуй его до 9 дек., 08:59.',
      })
    })

    it('names UTC while no zone is kept', () => {
      expect(messageText(ends([jane]), 'full', 'en', label).body).toContain('before Dec 11, 07:59 UTC.')
    })

    it('hides the accounts behind the preview and takes one line of a digest', () => {
      expect(messageText(ends([jane]), 'event', 'en', label)).toEqual({ title: 'Even Keel', body: 'A limit reset burns soon' })
      expect(digestText([ends([jane])], 'full', 'en', label, 'UTC').body).toBe('A limit reset burns in 3 days: jane.doe: week 64% used. Use it before Dec 11, 07:59.')
    })
  })
})

describe('reports that came (BTN-2430)', () => {
  const told = { project: 'p1', kind: 'day' as const, reports: ['r1'], from: '2026-12-23T07:00:00Z', to: '2026-12-24T07:00:00Z', zone: 'Europe/Berlin', done: 14, waits: 2 }
  const came = (fields: Partial<typeof told> = {}) => event({ kind: 'report', project: 'p1', notice: notice('eventLog.report', { ...told, ...fields }) })

  it('name the project and the day, and say what was done and what waits', () => {
    expect(messageText(came(), 'full', 'en', label)).toEqual({ title: 'Demo: report for Dec 24', body: '14 done, 2 wait for you.' })
    expect(messageText(came({ done: 0, waits: 0 }), 'full', 'ru', label)).toEqual({ title: 'Demo: отчёт за 24 дек.', body: 'Ни одной сделанной задачи.' })
  })

  it('come as one message for several projects, which opens them all', () => {
    const several = came({ reports: ['r1', 'r2', 'r3'], done: 31 })
    expect(messageText(several, 'full', 'en', label)).toEqual({ title: 'Reports for Dec 24 are ready', body: '31 done in 3 projects, 2 wait for you.' })
    expect(eventPath(several)).toBe('/p/p1?report=r1%2Cr2%2Cr3')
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
