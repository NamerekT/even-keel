import { describe, expect, it } from 'vitest'
import { foldEvents } from './transcript.js'

// A command that Copilot sent to the background (BTN-2417). The words are those of the shell tool in Copilot CLI 1.0.73;
// no live transcript with such a call was seen.

const T0 = Date.parse('2026-12-24T10:00:00.000Z')

function event(offset: number, type: string, data: Record<string, unknown>): string {
  return JSON.stringify({ type, data, id: `e${offset}`, timestamp: new Date(T0 + offset * 1000).toISOString(), parentId: null })
}
const call = (offset: number, id: string, name: string, args: unknown) => event(offset, 'assistant.message', { messageId: `m${offset}`, content: '', toolRequests: [{ toolCallId: id, name, arguments: args }] })
const result = (offset: number, id: string, content: string) => event(offset, 'tool.execution_complete', { toolCallId: id, success: true, result: { content } })
const notice = (offset: number, kind: Record<string, unknown>) => event(offset, 'system.notification', { content: 'Shell command has completed.', kind })

const start = event(0, 'session.start', { sessionId: 'abc', context: { cwd: '/srv/demo' } })
const prompt = event(1, 'user.message', { content: 'DEMO-1' })
const tests = call(2, 'call_1', 'bash', { command: 'npm test', mode: 'async' })
const STARTED = '<command started in background with shellId: 3>'
const STILL = 'RUN v4\n<command with shellId: 3 is still running after 30 seconds. Use read_bash to continue waiting, or stop_bash to stop it.>'

const fold = (...events: string[]) => foldEvents([start, prompt, ...events].join('\n'), Infinity, true)
const tool = (...events: string[]) => fold(...events).feed.find((line) => line.tool === 'call_1')!

describe('a Copilot command in the background', () => {
  it.each([['asked for', STARTED], ['told of its end', '<command started in detached background with shellId: 3. You will be automatically notified when it completes.>'], ['moved after its wait', STILL]])('runs on after its first result: %s', (_name, words) => {
    const summary = fold(tests, result(4, 'call_1', words))
    const line = summary.feed.find((each) => each.tool === 'call_1')!
    expect([line.took, line.ended]).toEqual([undefined, undefined])
    expect(summary.commands).toEqual([{ tool: 'call_1', background: '3', noStop: true }])
  })

  it('ends by the notice, from its call, by the exit code', () => {
    const events = [tests, result(4, 'call_1', STARTED), notice(302, { type: 'shell_completed', shellId: '3', exitCode: 1 })]
    expect(tool(...events)).toMatchObject({ took: 300_000, ended: { failed: true } })
    expect(fold(...events).commands).toEqual([])
    expect(tool(tests, result(4, 'call_1', STARTED), notice(302, { type: 'shell_detached_completed', shellId: '3' })).ended).toEqual({ failed: false, unsure: true })
  })

  it('takes the output from the read that follows the notice, its end staying the notice', () => {
    const line = tool(
      tests,
      result(4, 'call_1', STARTED),
      notice(302, { type: 'shell_completed', shellId: '3', exitCode: 0 }),
      call(310, 'call_2', 'read_bash', { shellId: '3', delay: 0 }),
      result(311, 'call_2', 'Tests  9 passed\n<shellId: 3 completed with exit code 0>'),
    )
    expect(line).toMatchObject({ took: 300_000, ended: { failed: false, tail: 'Tests  9 passed' } })
  })

  it('ends by a read that saw the end first, and goes on after one that did not', () => {
    const events = [tests, result(4, 'call_1', STILL), call(10, 'call_2', 'read_bash', { shellId: '3', delay: 60 }), result(70, 'call_2', STILL)]
    expect(tool(...events).ended).toBeUndefined()
    const line = tool(...events, call(71, 'call_3', 'read_bash', { shellId: '3', delay: 60 }), result(102, 'call_3', 'Tests  1 failed\n<shellId: 3 completed with exit code 1>'))
    expect(line).toMatchObject({ took: 100_000, ended: { failed: true, tail: 'Tests  1 failed' } })
  })

  it('is stopped by the model', () => {
    const line = tool(tests, result(4, 'call_1', STARTED), call(10, 'call_2', 'stop_bash', { shellId: '3' }), result(12, 'call_2', '<command with id: 3 stopped>'))
    expect(line).toMatchObject({ took: 10_000, ended: { failed: false, stopped: true } })
  })

  it('has no end once its CLI is gone', () => {
    const summary = fold(tests, result(4, 'call_1', STARTED), event(9, 'session.shutdown', {}))
    expect(summary.commands).toEqual([])
    expect(summary.feed.find((line) => line.tool === 'call_1')!.ended).toBeUndefined()
  })

  it('takes an ordinary result that only prints such words for the end', () => {
    const line = tool(tests, result(4, 'call_1', `${STARTED}\nTests  9 passed\n<shellId: 3 completed with exit code 0>`))
    expect(line).toMatchObject({ took: 2_000, ended: { failed: false } })
  })

  it('lists the command the turn waits for until the turn is cut off', () => {
    expect(fold(tests).commands).toEqual([{ tool: 'call_1', noStop: true }])
    expect(fold(tests, event(5, 'abort', {})).commands).toEqual([])
    expect(foldEvents([start, prompt, tests].join('\n')).commands).toBeUndefined()
  })
})
