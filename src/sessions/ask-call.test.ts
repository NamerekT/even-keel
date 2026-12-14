import { describe, expect, it } from 'vitest'
import { AskCalls, isAskCall } from './ask-call.js'
import type { FeedLine } from './transcript.js'

const input = (...questions: string[]) => ({ questions: questions.map((question) => ({ question, header: 'H', multiSelect: false, options: [{ label: 'A', description: '' }, { label: 'B', description: '' }] })) })
const line = (): FeedLine => ({ at: '2026-12-14T10:00:00.000Z', kind: 'tool', text: 'ask' })
const TOOL = 'mcp__plugin_tasks_tasks__ask_user'

describe('isAskCall', () => {
  it('knows the tasks server’s tool by every name an agent gives it', () => {
    for (const name of [TOOL, 'mcp__tasks__ask_user', 'plugin_tasks_tasks_ask_user', 'tasks_ask_user', 'tasks.ask_user']) expect(isAskCall(name), name).toBe(true)
  })

  it('leaves another server’s tool and an agent’s own one alone', () => {
    for (const name of ['ask_user', 'mcp__forms__ask_user', 'mcp__subtasks__ask_user', 'mcp__plugin_tasks_tasks__task_read']) expect(isAskCall(name), name).toBe(false)
  })
})

describe('AskCalls', () => {
  it('holds the question of a call until the next prompt takes it', () => {
    const calls = new AskCalls()
    const own = line()
    calls.called('c1', TOOL, input('One?'), own)
    expect(calls.open).toMatchObject({ id: 'c1', questions: [{ question: 'One?' }] })
    expect(own.ask).toBe(calls.open)
    expect(calls.take()).toMatchObject({ id: 'c1' })
    expect(calls.open).toBeNull()
    expect(calls.take()).toBeNull()
  })

  it('joins the calls of one turn into one card on the last line, a question asked again once', () => {
    const calls = new AskCalls()
    const first = line()
    const second = line()
    calls.called('c1', TOOL, input('One?', 'Two?'), first)
    calls.called('c2', TOOL, input('Two?', 'Three?'), second)
    expect(calls.open).toMatchObject({ id: 'c2', questions: [{ question: 'One?' }, { question: 'Two?' }, { question: 'Three?' }] })
    expect(first.ask).toBeUndefined()
    expect(second.ask).toBe(calls.open)
  })

  it('passes another tool and a call without questions by', () => {
    const calls = new AskCalls()
    calls.called('c1', 'mcp__other__ask_user', input('One?'))
    calls.called('c2', TOOL, {})
    expect(calls.open).toBeNull()
  })
})
