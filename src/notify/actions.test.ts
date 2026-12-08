import { describe, expect, it } from 'vitest'
import type { AccountView } from '../account/model.js'
import type { EventDraft } from '../event-log/model.js'
import type { AnswerRequest } from '../server-control.js'
import { ACTION_TTL_MS, NotifyActions, type IssuedAction } from './actions.js'
import type { ClassifyInput } from './classify.js'

const answer = { kind: 'answer' as const, project: 'p1', task: 'ABC-1', sessionId: 's1', ask: 'tool-1', question: 'Which way?', options: ['Left', 'Right'] }
const asking = (id: string) => [{ task: 'ABC-1', sessionId: 's1', asking: true, ask: { id, questions: [] } }]
const account = (key: string, fields: object = {}) => ({ key, name: null, agent: 'claude', needsLogin: false, status: { loggedIn: true }, ...fields })

function setup(input: Partial<ClassifyInput>) {
  let now = new Date('2026-12-08T10:00:00Z')
  const answers: AnswerRequest[] = []
  const switches: string[] = []
  const events: EventDraft[] = []
  const saved: IssuedAction[][] = []
  const actions = new NotifyActions([], {
    input: () => ({ sessions: [], fixes: {}, account: { active: 'a', accounts: [], pool: [], apps: [], login: null } as unknown as AccountView, ...input }),
    answer: async (request) => void answers.push(request),
    switchTo: async (key) => void switches.push(key),
    event: (draft) => events.push(draft),
    save: (list) => saved.push(list),
    now: () => now,
  })
  return { actions, answers, switches, events, saved, later: (ms: number) => (now = new Date(now.getTime() + ms)) }
}

describe('NotifyActions', () => {
  it('answers by the option chosen, once, and writes it to the log', async () => {
    const { actions, answers, events } = setup({ sessions: asking('tool-1') } as Partial<ClassifyInput>)
    const issued = actions.issue(answer, (name) => name)
    expect(issued.choices).toEqual([{ id: '0', label: 'Left' }, { id: '1', label: 'Right' }])
    expect(await actions.perform(issued.id, '1', 'Phone')).toBe('done')
    expect(answers).toEqual([{ project: 'p1', task: 'ABC-1', sessionId: 's1', ask: 'tool-1', answers: { 'Which way?': 'Right' }, text: '', files: [], renew: false }])
    expect(events.map((draft) => draft.notice.params)).toEqual([{ what: 'answer', via: 'Phone', choice: 'Right', task: 'ABC-1' }])
    expect(await actions.perform(issued.id, '1', 'Phone')).toBe('unknown')
  })

  it('says the question is closed when it was answered elsewhere, and answers nothing', async () => {
    const { actions, answers, events } = setup({ sessions: asking('tool-2') } as Partial<ClassifyInput>)
    const { id } = actions.issue(answer, (name) => name)
    expect(await actions.perform(id, '0', 'Phone')).toBe('closed')
    expect(answers).toEqual([])
    expect(events[0]!.notice.params).toMatchObject({ closed: true })
  })

  it('switches the account only while it can be switched to', async () => {
    const view = (accounts: object[]) => ({ active: 'a', accounts, pool: [], apps: [], login: null }) as unknown as AccountView
    const free = setup({ account: view([account('a'), account('b')]) })
    const switched = free.actions.issue({ kind: 'switch', account: 'b', name: 'Spare' }, (name) => `Switch to ${name}`)
    expect(switched.choices).toEqual([{ id: 'switch', label: 'Switch to Spare' }])
    expect(await free.actions.perform(switched.id, 'switch', 'Phone')).toBe('done')
    expect(free.switches).toEqual(['b'])
    const gone = setup({ account: view([account('a'), account('b', { needsLogin: true })]) })
    const { id } = gone.actions.issue({ kind: 'switch', account: 'b', name: 'Spare' }, (name) => name)
    expect(await gone.actions.perform(id, 'switch', 'Phone')).toBe('closed')
    expect(gone.switches).toEqual([])
  })

  it('answers a question in words as they are, once, and the log names the text (BTN-2034)', async () => {
    const { actions, answers, events } = setup({ sessions: asking('tool-1') } as Partial<ClassifyInput>)
    const issued = actions.issue(answer, (name) => name)
    expect(issued.text).toBe(true)
    expect(actions.issued(issued.id)).toEqual(answer)
    expect(await actions.answerText(issued.id, 'Left, but check twice', 'Telegram')).toBe('done')
    expect(answers).toEqual([{ project: 'p1', task: 'ABC-1', sessionId: 's1', ask: 'tool-1', answers: {}, text: 'Left, but check twice', files: [], renew: false }])
    expect(events.map((draft) => draft.notice.params)).toEqual([{ what: 'answer', via: 'Telegram', choice: 'Left, but check twice', task: 'ABC-1' }])
    expect(actions.issued(issued.id)).toBeUndefined()
    expect(await actions.answerText(issued.id, 'again', 'Telegram')).toBe('unknown')
  })

  it('takes no text for a switch nor an empty one, and says a question answered elsewhere is closed', async () => {
    const { actions, answers } = setup({ sessions: asking('tool-2') } as Partial<ClassifyInput>)
    const switching = actions.issue({ kind: 'switch', account: 'b', name: 'Spare' }, (name) => name)
    expect(switching.text).toBe(false)
    expect(await actions.answerText(switching.id, 'yes', 'Telegram')).toBe('unknown')
    const { id } = actions.issue(answer, (name) => name)
    expect(await actions.answerText(id, '  ', 'Telegram')).toBe('unknown')
    expect(await actions.answerText(id, 'Left', 'Telegram')).toBe('closed')
    expect(answers).toEqual([])
  })

  it('forgets an action older than a day and a choice it does not offer', async () => {
    const { actions, later } = setup({ sessions: asking('tool-1') } as Partial<ClassifyInput>)
    const { id } = actions.issue(answer, (name) => name)
    expect(await actions.perform(id, '7', 'Phone')).toBe('unknown')
    later(ACTION_TTL_MS + 1)
    expect(await actions.perform(id, '0', 'Phone')).toBe('unknown')
  })
})
