import { describe, expect, it, vi } from 'vitest'
import { createChat } from './chat.js'
import type { Mailbox } from './mailbox.js'

const chat = 'chat-123456abcdef'

function setup() {
  const dispatcher = { answerable: vi.fn(), answer: vi.fn().mockResolvedValue(true), renew: vi.fn(), closed: vi.fn().mockResolvedValue(true) }
  const resumeChat = vi.fn().mockResolvedValue(true)
  const { mailRelay } = createChat({
    dispatcher,
    mailbox: {} as Mailbox,
    configuredProject: (task) => (task === 'ABC-1' ? 'project' : undefined),
    liveView: () => undefined,
    midTurn: () => false,
    steering: () => false,
    steer: async () => false,
    resumeChat,
    language: () => 'en',
    changed: () => {},
    log: () => {},
    now: () => new Date(),
  })
  return { mailRelay, dispatcher, resumeChat }
}

describe('an answer the chain keeps for a skipped task (BTN-2187)', () => {
  function held(isHeld: boolean) {
    const log: string[] = []
    const mailbox = { listens: () => false, dismiss: vi.fn(), giveBack: vi.fn() }
    const changed = vi.fn()
    const dispatcher = {
      answerable: vi.fn().mockReturnValue({ chain: null, current: null, session: { sessionId: 'session-1', workdir: '/work' }, midTurn: false, held: isHeld }),
      answer: vi.fn().mockResolvedValue(true),
      renew: vi.fn(),
      closed: vi.fn().mockResolvedValue(false),
    }
    const chat = createChat({
      dispatcher,
      mailbox: mailbox as unknown as Mailbox,
      configuredProject: () => 'project',
      liveView: () => undefined,
      midTurn: () => false,
      steering: () => false,
      steer: async () => false,
      language: () => 'en',
      changed,
      log: (line) => log.push(line),
      now: () => new Date(),
    })
    return { ...chat, dispatcher, mailbox, log, changed }
  }
  const reply = { from: 'page' as const, answers: {}, text: 'Remove it', files: [] }

  it("hands the dispatcher the user's own words with the prompt", async () => {
    const { answerSession, dispatcher, log } = held(true)
    await answerSession('project', 'ABC-1', 'session-1', null, reply)
    expect(dispatcher.answer).toHaveBeenCalledWith('project', 'ABC-1', 'session-1', null, expect.stringContaining('Remove it'), { text: 'Remove it', files: [] })
    expect(log.filter((line) => line.includes('goes to the session'))).toEqual([])
  })

  it('says an answer that is not kept goes to the session', async () => {
    const { answerSession, log } = held(false)
    await answerSession('project', 'ABC-1', 'session-1', null, reply)
    expect(log).toEqual([expect.stringContaining('goes to the session session-1')])
  })

  it('puts an answer that cannot be delivered back into the chat', async () => {
    const { giveBack, mailbox, changed } = held(true)
    await giveBack('project', 'ABC-1', 'session-1', 'Remove it', ['a.png'])
    expect(mailbox.giveBack).toHaveBeenCalledWith('ABC-1', 'session-1', 'Remove it', ['a.png'], 'gone')
    expect(changed).toHaveBeenCalled()
  })
})

describe("the mailbox's relay of a project chat (BTN-1346)", () => {
  it("resumes a chat's session through the chats, never the chain", async () => {
    const { mailRelay, dispatcher, resumeChat } = setup()
    await expect(mailRelay.resume(chat, 'session-1', 'And the tests?')).resolves.toBe(true)
    expect(resumeChat).toHaveBeenCalledWith(chat, 'session-1', 'And the tests?')
    expect(dispatcher.answer).not.toHaveBeenCalled()
  })

  it('never takes a chat for a closed task', async () => {
    const { mailRelay, dispatcher } = setup()
    await expect(mailRelay.closed(chat)).resolves.toBe(false)
    expect(dispatcher.closed).not.toHaveBeenCalled()
    await expect(mailRelay.closed('ABC-1')).resolves.toBe(true)
  })

  it("resumes a task's session through the chain as before", async () => {
    const { mailRelay, dispatcher, resumeChat } = setup()
    await mailRelay.resume('ABC-1', 'session-2', 'Go on')
    expect(dispatcher.answer).toHaveBeenCalledWith('project', 'ABC-1', 'session-2', null, 'Go on')
    expect(resumeChat).not.toHaveBeenCalled()
  })
})
