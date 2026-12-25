import { describe, expect, it } from 'vitest'
import { cronNext } from './cron.js'
import { TranscriptFold } from './transcript.js'

const MINUTE = 60_000
const START = Date.UTC(2026, 11, 25, 12, 0, 0)
const iso = (minutes: number) => new Date(START + minutes * MINUTE).toISOString()

const says = (at: number, text: string) =>
  JSON.stringify({ type: 'assistant', isSidechain: false, timestamp: iso(at), message: { id: `m${at}`, role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text }], stop_reason: 'end_turn' } })
const prompt = (at: number, text: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ type: 'user', isSidechain: false, timestamp: iso(at), message: { role: 'user', content: text }, ...extra })
const call = (at: number, id: string, name: string, input: Record<string, unknown>) =>
  JSON.stringify({ type: 'assistant', isSidechain: false, timestamp: iso(at), message: { id: `m-${id}`, role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id, name, input }], stop_reason: 'tool_use' } })
const answer = (at: number, id: string, toolUseResult?: unknown, failed = false) =>
  JSON.stringify({
    type: 'user', isSidechain: false, timestamp: iso(at), ...(toolUseResult !== undefined && { toolUseResult }),
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok', ...(failed && { is_error: true }) }] },
  })
const fires = (at: number, taskId: string) => JSON.stringify({ type: 'system', subtype: 'scheduled_task_fire', taskId, timestamp: iso(at) })

const oneShot = (at: number, id: string, due: number) => [
  call(at, `call-${id}`, 'CronCreate', { cron: '51 16 25 12 *', prompt: `go on with ${id}`, recurring: false }),
  answer(at, `call-${id}`, { id, humanSchedule: 'once', recurring: false, durable: false, nextFireAt: START + due * MINUTE }),
]
const loop = (at: number, id: string, due: number) => [
  call(at, `call-${id}`, 'CronCreate', { cron: '*/5 * * * *', prompt: 'check the deploy', recurring: true }),
  answer(at, `call-${id}`, { id, humanSchedule: 'every 5 minutes', recurring: true, durable: false, nextFireAt: START + due * MINUTE }),
]
const wakeup = (at: number, id: string, due: number) => [
  call(at, id, 'ScheduleWakeup', { delaySeconds: 1800, noop: true, prompt: 'wait for the tests', reason: 'fallback' }),
  answer(at, id, { scheduledFor: START + due * MINUTE, clampedDelaySeconds: 1800, wasClamped: false }),
]

function summaryOf(...lines: (string | string[])[]) {
  const fold = new TranscriptFold()
  for (const line of lines.flat()) fold.push(line)
  return fold.summary()
}

const timesOf = (...lines: (string | string[])[]) => (summaryOf(...lines).alarms ?? []).map(({ at }) => at)

describe('the alarms of a transcript', () => {
  it('reads the time of a CronCreate and of a ScheduleWakeup, the nearest first', () => {
    const { alarms } = summaryOf(prompt(0, 'do it'), oneShot(1, 'a1', 40), wakeup(2, 'w1', 32), says(3, 'I go on by myself'))
    expect(alarms).toEqual([
      { tool: 'wakeup', setAt: iso(2), at: iso(32) },
      { tool: 'cron', setAt: iso(1), at: iso(40) },
    ])
  })

  it('has none without a call, and none of a call that failed or was not answered', () => {
    expect(summaryOf(prompt(0, 'do it'), says(1, 'done')).alarms).toBeUndefined()
    expect(timesOf(call(1, 'c', 'CronCreate', { cron: '* * * * *', prompt: 'x' }), answer(1, 'c', { id: 'c1', nextFireAt: START + 9 * MINUTE }, true))).toEqual([])
    expect(timesOf(call(1, 'c', 'CronCreate', { cron: '* * * * *', prompt: 'x' }))).toEqual([])
  })

  it('drops a cron that was deleted and keeps the other one', () => {
    const lines = [...oneShot(1, 'a1', 20), ...oneShot(2, 'a2', 30), call(3, 'd', 'CronDelete', { id: 'a1' }), answer(3, 'd', { id: 'a1' })]
    expect(timesOf(lines)).toEqual([iso(30)])
  })

  it.each([
    ['its answer says so', { scheduledFor: 0, clampedDelaySeconds: 0, wasClamped: false, stopped: true, cancelledWakeups: 1 }],
    ['the answer brings no result', undefined],
  ])('drops a stopped wakeup when %s', (_name, result) => {
    expect(timesOf(wakeup(1, 'w1', 32), call(5, 'w2', 'ScheduleWakeup', { stop: true }), answer(5, 'w2', result))).toEqual([])
  })

  it('keeps the last wakeup alone: a new one replaces it', () => {
    expect(timesOf(wakeup(1, 'w1', 32), wakeup(5, 'w2', 36))).toEqual([iso(36)])
  })

  it('uses a one-shot up when it fires, a little early too', () => {
    expect(timesOf(oneShot(1, 'a1', 30), fires(28.5, 'a1'))).toEqual([])
    expect(timesOf(wakeup(1, 'w1', 30), fires(30, 'loop-id'))).toEqual([])
  })

  it('uses a one-shot up by any line after its time, though no fire row was seen', () => {
    expect(timesOf(oneShot(1, 'a1', 30), says(31, 'awake'))).toEqual([])
  })

  it('leaves a wakeup far ahead alone when a cron it does not know fires', () => {
    expect(timesOf(wakeup(1, 'w1', 50), fires(10, 'another'))).toEqual([iso(50)])
  })

  it('moves a recurring cron on to its next run, by the shift of the first one', () => {
    const lines = [prompt(0, 'watch it'), ...loop(1, 'a1', 6), says(2, 'watching')]
    expect(summaryOf(lines).alarms).toEqual([{ tool: 'cron', setAt: iso(1), at: iso(6), recurring: true }])
    expect(timesOf(lines, fires(6, 'a1'), prompt(6, 'check the deploy', { isMeta: true }), says(7, 'not yet'))).toEqual([iso(11)])
  })
})

describe('the last reply of a turn no alarm began', () => {
  const set = [prompt(0, 'watch it'), ...loop(1, 'a1', 5), says(2, 'watching')]

  it('stays at the turn that set the alarm while the alarm runs the turns', () => {
    const summary = summaryOf(set, fires(5, 'a1'), prompt(5, 'check the deploy', { isMeta: true }), says(6, 'not yet'), fires(10, 'a1'), prompt(10, 'check the deploy', { isMeta: true }), says(11, 'not yet'))
    expect(summary.ownReplyAt).toBe(iso(2))
    expect(summary.lastReplyAt).toBe(iso(11))
  })

  it('knows the turn by the prompt when no fire row came', () => {
    expect(summaryOf(set, prompt(5, 'check the deploy'), says(6, 'not yet')).ownReplyAt).toBe(iso(2))
  })

  it('moves on with a turn the user began', () => {
    expect(summaryOf(set, fires(5, 'a1'), prompt(5, 'check the deploy', { isMeta: true }), says(6, 'not yet'), prompt(7, 'what is up?'), says(8, 'all well')).ownReplyAt).toBe(iso(8))
  })
})

describe('cronNext', () => {
  const at = (...parts: [number, number, number, number, number]) => new Date(...parts).getTime()

  it.each([
    ['*/5 * * * *', at(2026, 11, 25, 16, 51), at(2026, 11, 25, 16, 55)],
    ['51 16 25 12 *', at(2026, 11, 25, 16, 39), at(2026, 11, 25, 16, 51)],
    ['51 16 25 12 *', at(2026, 11, 25, 16, 51), at(2027, 11, 25, 16, 51)],
    ['0 9 * * 1-5', at(2026, 11, 25, 10, 0), at(2026, 11, 28, 9, 0)],
    ['0 9 * * 7', at(2026, 11, 25, 10, 0), at(2026, 11, 27, 9, 0)],
    ['0,30 8-9 * * *', at(2026, 11, 25, 9, 30), at(2026, 11, 26, 8, 0)],
    ['0 9 13 * 5', at(2026, 11, 25, 10, 0), at(2027, 0, 1, 9, 0)],
    ['0 0 1 */3 *', at(2026, 11, 25, 10, 0), at(2027, 0, 1, 0, 0)],
  ])('%s after %d', (cron, after, next) => {
    expect(cronNext(cron, after)).toBe(next)
  })

  it.each(['', '* * * *', '60 * * * *', '@daily', '0 9 * * MON', '*/0 * * * *', '0 0 31 2 *'])('gives nothing for "%s"', (cron) => {
    expect(cronNext(cron, START)).toBeNull()
  })
})
