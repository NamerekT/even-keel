import { describe, expect, it } from 'vitest'
import { CUT_OFF_REPLY } from '../sessions/cutoff.js'
import { setup, task, pause } from './dispatcher.fixture.js'
import type { HandoffSession } from './relay.js'

const MIN = 60_000
const t0 = Date.parse('2026-09-26T12:00:00Z')
const at = (minutes: number) => new Date(t0 + minutes * MIN).toISOString()
const cut = (turn = at(-1), sessionId = 'session-1'): HandoffSession => ({
  sessionId, agentId: 'agent-1', account: 'global',
  cwd: 'D:/fake', workdir: 'D:/fake', branch: 'abc-1/task', transcript: null,
  lastReplyAt: turn, recent: [], lastMessage: null, checkpoint: null, cutOff: turn,
})
const check = async (context: ReturnType<typeof setup>, minutes: number) => {
  context.clock.now = new Date(at(minutes))
  context.dispatcher.check()
  await context.dispatcher.idle()
}
const running = async (continueCutOff = true) => {
  const context = setup({ continueCutOff })
  context.dispatcher.setTasks('ABC', [task('ABC-1')])
  context.dispatcher.start('ABC')
  await context.dispatcher.idle()
  context.handoffs['ABC-1'] = cut()
  return context
}

describe('continuing a turn a restart broke off (BTN-1970)', () => {
  it('leaves the turn to the user while the project does not continue one', async () => {
    const c = await running(false)
    await check(c, 0)
    await check(c, 10)
    expect(c.relays).toEqual([])
    expect(c.dispatcher.state.active[0]?.current?.cutOff).toBeUndefined()
  })

  it('sends CUT_OFF_REPLY once, three minutes after it first saw the turn', async () => {
    const c = await running()
    await check(c, 0)
    await check(c, 2)
    expect(c.relays).toEqual([])
    await check(c, 3)
    expect(c.relays).toEqual([{ kind: 'reply', task: 'ABC-1', sessionId: 'session-1', prompt: CUT_OFF_REPLY }])
    expect(c.journal.at(-1)).toMatchObject({ reason: 'resume', cause: 'cutOff', sessionId: 'session-1', previous: 'session-1' })
    expect(c.dispatcher.state.active[0]?.current?.cutOff).toBe(at(-1))
    await check(c, 10)
    expect(c.relays).toHaveLength(1)
  })

  it('does not send for a turn it dealt with before a second restart', async () => {
    const c = await running()
    await check(c, 0)
    await check(c, 3)
    const restored = setup({ state: structuredClone(c.dispatcher.state), continueCutOff: true })
    restored.dispatcher.setTasks('ABC', [task('ABC-1')])
    restored.handoffs['ABC-1'] = cut()
    await check(restored, 4)
    await check(restored, 10)
    expect(restored.relays).toEqual([])
  })

  it('leaves the user a turn of the same session that broke off again in one process', async () => {
    const c = await running()
    await check(c, 0)
    await check(c, 3)
    c.handoffs['ABC-1'] = cut(at(5))
    await check(c, 6)
    await check(c, 10)
    expect(c.relays).toHaveLength(1)
    expect(c.dispatcher.state.active[0]?.current?.cutOff).toBe(at(5))
    expect(c.log.some((line) => line.includes('broke off again'))).toBe(true)
  })

  it('does not send after the user answered, even before the transcript updates', async () => {
    const c = await running()
    await check(c, 0)
    c.clock.now = new Date(at(1))
    expect(await c.dispatcher.answer('ABC', 'ABC-1', 'session-1', null, 'Go on')).toBe(true)
    await check(c, 4)
    expect(c.relays.map((relay) => relay.prompt)).toEqual(['Go on'])
  })

  it('waits while the session is busy or the chain is paused', async () => {
    const c = await running()
    await check(c, 0)
    c.busy.add('ABC-1')
    await check(c, 4)
    expect(c.relays).toEqual([])
    c.busy.clear()
    pause(c.dispatcher, 'ABC')
    await check(c, 5)
    expect(c.relays).toEqual([])
  })

  it('does not act on a cut turn of another session than the current one', async () => {
    const c = await running()
    c.handoffs['ABC-1'] = cut(at(-1), 'old-session')
    await check(c, 0)
    await check(c, 4)
    expect(c.relays).toEqual([])
  })
})
