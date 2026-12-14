import { describe, expect, it } from 'vitest'
import { RolloutFold } from '../codex/rollout.js'
import { foldEvents } from '../copilot/transcript.js'
import { foldSession } from '../opencode/transcript.js'
import type { TranscriptSummary } from './transcript.js'

/** One turn's steps, the same for every agent: the fold of each reads them from its own transcript. */
type Step = { prompt: string } | { say: string } | { ask: string; refused?: boolean } | { error: string }

const INPUT = { questions: [{ question: 'Which colour?', header: 'Colour', multiSelect: true, options: [{ label: 'Red', description: '' }, { label: 'Blue', description: '' }] }] }
const QUESTIONS = INPUT.questions
const T0 = Date.parse('2026-12-14T10:00:00.000Z')
const iso = (index: number) => new Date(T0 + index * 1000).toISOString()

function codex(steps: Step[], whole: boolean): TranscriptSummary {
  const fold = new RolloutFold(Infinity, whole)
  steps.forEach((step, index) => {
    const push = (payload: Record<string, unknown>) => fold.push(JSON.stringify({ timestamp: iso(index), type: 'event_msg', payload }))
    if ('prompt' in step) push({ type: 'item_completed', item: { type: 'UserMessage', content: [{ type: 'text', text: step.prompt }] } })
    else if ('say' in step) push({ type: 'item_completed', item: { type: 'AgentMessage', content: [{ type: 'Text', text: step.say }] } })
    else if ('error' in step) push({ type: 'error', message: step.error })
    else push({ type: 'item_completed', item: { id: step.ask, type: 'McpToolCall', server: 'plugin_tasks_tasks', tool: 'ask_user', arguments: INPUT, status: step.refused === true ? 'failed' : 'completed' } })
  })
  return fold.summary()
}

function opencode(steps: Step[], whole: boolean): TranscriptSummary {
  const at = (index: number) => T0 + index * 1000
  const messages = steps.map((step, index) => ({ id: `m${index}`, at: at(index), data: JSON.stringify('prompt' in step ? { role: 'user' } : { role: 'assistant', ...('error' in step ? { error: { name: 'APIError', data: { message: step.error } } } : {}) }) }))
  const parts = steps.flatMap((step, index) => {
    if ('error' in step) return []
    const data = 'prompt' in step ? { type: 'text', text: step.prompt } : 'say' in step ? { type: 'text', text: step.say } : { type: 'tool', tool: 'plugin_tasks_tasks_ask_user', callID: step.ask, state: { status: step.refused === true ? 'error' : 'completed', input: INPUT } }
    return [{ id: `p${index}`, message: `m${index}`, at: at(index), data: JSON.stringify(data) }]
  })
  return foldSession(messages, parts, Infinity, whole)
}

function copilot(steps: Step[], whole: boolean): TranscriptSummary {
  const lines = steps.flatMap((step, index) => {
    const event = (type: string, data: Record<string, unknown>) => JSON.stringify({ type, data, timestamp: iso(index) })
    if ('prompt' in step) return [event('user.message', { content: step.prompt })]
    if ('say' in step) return [event('assistant.message', { content: step.say, toolRequests: [] })]
    if ('error' in step) return [event('session.error', { message: step.error })]
    return [
      event('assistant.message', { content: '', toolRequests: [{ toolCallId: step.ask, name: 'plugin_tasks_tasks-ask_user', arguments: INPUT }] }),
      event('tool.execution_complete', { toolCallId: step.ask, success: step.refused !== true, result: { content: '' } }),
    ]
  })
  return foldEvents(lines.join('\n'), Infinity, whole)
}

describe.each([['Codex', codex], ['OpenCode', opencode], ['Copilot', copilot]] as const)('ask_user in the transcript of %s (BTN-2138)', (_, fold) => {
  const asked: Step[] = [{ prompt: 'ABC-1' }, { ask: 'c1' }, { say: 'I asked the user.' }]

  it('opens the question of a call that went through, with its line in the whole feed', () => {
    expect(fold(asked, false)).toMatchObject({ asking: true, ask: { id: 'c1', questions: QUESTIONS } })
    expect(fold(asked, false).feed.some((line) => line.ask !== undefined)).toBe(false)
    expect(fold(asked, true).feed.filter((line) => line.ask !== undefined)).toMatchObject([{ kind: 'tool', ask: { id: 'c1', questions: QUESTIONS } }])
  })

  it('closes it with the next prompt, the answer of the question', () => {
    const summary = fold([...asked, { prompt: '- "Which colour?" → Red, Blue\n\nand hurry\n' }], true)
    expect(summary).toMatchObject({ asking: false, ask: null })
    expect(summary.feed.at(-1)).toMatchObject({ kind: 'answer', text: 'and hurry', answers: { ask: 'c1', answers: { 'Which colour?': 'Red, Blue' } } })
  })

  it('opens nothing for a refused call', () => {
    expect(fold([{ prompt: 'ABC-1' }, { ask: 'c1', refused: true }, { say: 'Red then.' }], true)).toMatchObject({ asking: false, ask: null })
  })

  it('keeps the question when the turn is cut off after it: there is nothing to retry', () => {
    const cut: Step[] = [{ prompt: 'ABC-1' }, { ask: 'c1' }, { error: 'You have hit your usage limit' }]
    expect(fold(cut, false)).toMatchObject({ asking: true, apiError: null })
    expect(fold([{ prompt: 'ABC-1' }, { error: 'You have hit your usage limit' }], false).apiError).not.toBeNull()
  })
})
