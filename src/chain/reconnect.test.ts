import { describe, expect, it } from 'vitest'
import type { ReplyFrom } from '../machine/port.js'
import { noticeOf } from '../notice/notice.js'
import { PROMPTS } from './prompts.js'
import { setup, task } from './dispatcher.fixture.js'
import type { HandoffSession } from './relay.js'

const waiting = (): HandoffSession => ({
  sessionId: 'session-1', agentId: 'agent-1', account: 'global',
  cwd: 'D:/fake', workdir: 'D:/fake', branch: 'abc-1/task', transcript: null,
  lastReplyAt: '2026-12-01T12:00:00Z', recent: [], lastMessage: null, checkpoint: null,
})

const refusal = (act: () => void): string | undefined => {
  try {
    act()
  } catch (error) {
    return noticeOf(error).code
  }
  return undefined
}

const running = async (options: Parameters<typeof setup>[0] = {}) => {
  const replies: { prompt: string; user: ReplyFrom | undefined }[] = []
  const context = setup({
    ...options,
    reply: async (_task, session, prompt, user) => {
      replies.push({ prompt, user })
      return `${session.sessionId}-copy`
    },
  })
  context.dispatcher.setTasks('ABC', [task('ABC-1')])
  context.dispatcher.start('ABC')
  await context.dispatcher.idle()
  context.handoffs['ABC-1'] = waiting()
  return { ...context, replies }
}

describe('"Reconnect" of the chat (BTN-2041)', () => {
  it('resumes the waiting session with the current packages and logs a resume for packages', async () => {
    const c = await running()
    c.dispatcher.reconnect('ABC', 'ABC-1', 'session-1')
    await c.dispatcher.idle()
    expect(c.replies).toEqual([{ prompt: PROMPTS.ru.reconnect, user: 'reconnect' }])
    expect(c.journal.at(-1)).toMatchObject({ reason: 'resume', cause: 'packages', sessionId: 'session-1-copy', previous: 'session-1' })
    expect(c.dispatcher.state.active[0]?.current?.sessionId).toBe('session-1-copy')
  })

  it('refuses mid-turn', async () => {
    const c = await running({ busy: new Set(['ABC-1']) })
    expect(refusal(() => c.dispatcher.reconnect('ABC', 'ABC-1', 'session-1'))).toBe('chain.midTurn')
    await c.dispatcher.idle()
    expect(c.replies).toEqual([])
  })

  it('takes a turn that ended on its own background command as ended', async () => {
    const c = await running({ shell: new Set(['ABC-1']) })
    c.dispatcher.reconnect('ABC', 'ABC-1', 'session-1')
    await c.dispatcher.idle()
    expect(c.replies.map((reply) => reply.user)).toEqual(['reconnect'])
  })

  it('refuses while the session waits on its question', async () => {
    const c = await running({ asked: { 'ABC-1': 'ask-1' } })
    expect(refusal(() => c.dispatcher.reconnect('ABC', 'ABC-1', 'session-1'))).toBe('reconnect.asking')
  })

  it('refuses a session that is no longer the task\'s', async () => {
    const c = await running()
    expect(refusal(() => c.dispatcher.reconnect('ABC', 'ABC-1', 'session-0'))).toBe('answer.moved')
  })
})
