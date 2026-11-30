import { describe, expect, it, vi } from 'vitest'
import { memoryMailbox } from './mailbox.fixture.js'
import { mailFor, settleMail, type MailRelay } from './mailRelay.js'

const SESSION = '11111111-2222-4333-8444-555555555555'
const OTHER = '66666666-7777-4888-8999-000000000000'

async function relay(live: ReturnType<MailRelay['live']>, resume: MailRelay['resume'] = async () => true) {
  let now = Date.parse('2026-10-18T10:00:00.000Z')
  const mailbox = memoryMailbox(() => new Date(now))
  const resumed: { task: string; sessionId: string; prompt: string }[] = []
  const log: string[] = []
  let changes = 0
  const deps: MailRelay = {
    mailbox,
    live: () => live,
    resume: (task, sessionId, prompt) => {
      const delivery = resume(task, sessionId, prompt)
      resumed.push({ task, sessionId, prompt })
      return delivery
    },
    closed: async () => false,
    language: () => 'en',
    changed: () => changes++,
    log: (line) => log.push(line),
    now: () => new Date(now),
  }
  return { deps, mailbox, resumed, log, changes: () => changes, later: (seconds: number) => (now += seconds * 1000) }
}

// The first database of a file migrates the template, which under a full run takes longer than the default 5 s.
describe('settleMail', { timeout: 30_000 }, () => {
  it('settles a queued resume only after delivery and keeps timers and hooks from taking it again', async () => {
    const delivery = Promise.withResolvers<boolean>()
    const { deps, mailbox, later, resumed } = await relay({ sessionId: SESSION, midTurn: false, asking: false }, () => delivery.promise)
    mailbox.post('ABC-1', SESSION, 'one', [])
    later(11)
    settleMail(deps)
    expect(mailbox.of(SESSION)[0]?.fate).toBe('waiting')
    await settleMail(deps)
    await vi.waitFor(() => expect(resumed).toHaveLength(1))
    expect(await mailFor(deps, SESSION, 'PreToolUse')).toBeNull()
    delivery.resolve(true)
    await vi.waitFor(() => expect(mailbox.of(SESSION)[0]?.fate).toBe('delivered'))
  })

  it.each(['refused', 'rejected'])('returns a message after an asynchronous resume is %s', async (outcome) => {
    const delivery = Promise.withResolvers<boolean>()
    const { deps, mailbox, later } = await relay({ sessionId: SESSION, midTurn: false, asking: false }, () => delivery.promise)
    mailbox.post('ABC-1', SESSION, 'one', [])
    later(11)
    settleMail(deps)
    if (outcome === 'refused') delivery.resolve(false)
    else delivery.reject(new Error('resume failed'))
    await vi.waitFor(() => expect(mailbox.of(SESSION)[0]?.fate).toBe('returned'))
  })

  it('leaves a message to the hooks while the session works', async () => {
    const { deps, mailbox, later, changes } = await relay({ sessionId: SESSION, midTurn: true, asking: false })
    mailbox.post('ABC-1', SESSION, 'one', [])
    later(60)
    settleMail(deps)
    expect(mailbox.waiting().map((mail) => mail.text)).toEqual(['one'])
    expect(changes()).toBe(0)
  })

  it('resumes a session that ended its turn without taking the messages, all of them in one prompt', async () => {
    const { deps, mailbox, later, resumed } = await relay({ sessionId: SESSION, midTurn: false, asking: false })
    mailbox.post('ABC-1', SESSION, 'one', [])
    mailbox.post('ABC-1', SESSION, 'two', [])
    later(11)
    await settleMail(deps)
    expect(resumed).toHaveLength(1)
    expect(resumed[0]!.prompt).toContain('one')
    expect(resumed[0]!.prompt).toContain('two')
    expect(mailbox.of(SESSION).map((mail) => [mail.fate, mail.event])).toEqual([
      ['delivered', 'resume'],
      ['delivered', 'resume'],
    ])
  })

  it('gives the message back when the session asked a question meanwhile', async () => {
    const { deps, mailbox, later, resumed, changes } = await relay({ sessionId: SESSION, midTurn: false, asking: true })
    mailbox.post('ABC-1', SESSION, 'one', [])
    later(11)
    settleMail(deps)
    expect(resumed).toEqual([])
    expect(mailbox.of(SESSION).map((mail) => mail.fate)).toEqual(['returned'])
    expect(changes()).toBe(1)
  })

  it('gives the message back when the session is gone or another one took the task', async () => {
    const { deps, mailbox, later } = await relay({ sessionId: OTHER, midTurn: false, asking: false })
    mailbox.post('ABC-1', SESSION, 'one', [])
    later(11)
    await settleMail(deps)
    expect(mailbox.of(SESSION).map((mail) => mail.fate)).toEqual(['returned'])
  })

  it('gives the message back when the resume is refused', async () => {
    const { deps, mailbox, later, log } = await relay({ sessionId: SESSION, midTurn: false, asking: false }, () => {
      throw new Error('limit')
    })
    mailbox.post('ABC-1', SESSION, 'one', [])
    later(11)
    await settleMail(deps)
    expect(mailbox.of(SESSION).map((mail) => mail.fate)).toEqual(['returned'])
    expect(log.join('\n')).toContain('limit')
  })

  it('waits out the grace period after the post', async () => {
    const { deps, mailbox, later, resumed } = await relay({ sessionId: SESSION, midTurn: false, asking: false })
    mailbox.post('ABC-1', SESSION, 'one', [])
    later(5)
    settleMail(deps)
    expect(resumed).toEqual([])
    expect(mailbox.waiting()).toHaveLength(1)
  })

  describe('a message the session got mid-turn and never answered (BTN-1323)', () => {
    /** The hook took the message and the plugin posted it as the session's last line; the turn ended before an answer. */
    async function posted(live: { sessionId: string; midTurn: boolean; asking: boolean }) {
      const setup = await relay(live)
      setup.mailbox.post('ABC-1', SESSION, 'Mind the docs.', [])
      const hook = await mailFor(setup.deps, SESSION, 'PostToolUse')
      hook!.finish(true)
      const mail = { id: 'msg_03', text: hook!.message, at: setup.deps.now().toISOString() }
      setup.deps.unanswered = () => [{ task: 'ABC-1', sessionId: SESSION, mail }]
      return { ...setup, mail }
    }

    it('goes on with the session by a resume of the same text once its turn is over, and only once', async () => {
      const live = { sessionId: SESSION, midTurn: true, asking: false }
      const { deps, later, resumed, mail, log } = await posted(live)
      later(30)
      await settleMail(deps)
      expect(resumed).toEqual([])
      live.midTurn = false
      await settleMail(deps)
      expect(resumed).toEqual([{ task: 'ABC-1', sessionId: SESSION, prompt: mail.text }])
      await settleMail(deps)
      expect(resumed).toHaveLength(1)
      expect(log.join('\n')).toContain('went on by a resume')
    })

    it('waits out the grace period after the line', async () => {
      const { deps, later, resumed } = await posted({ sessionId: SESSION, midTurn: false, asking: false })
      later(5)
      await settleMail(deps)
      expect(resumed).toEqual([])
      later(6)
      await settleMail(deps)
      expect(resumed).toHaveLength(1)
    })

    it('leaves alone a session that asked, a task over for the chain and a message this mailbox never gave it', async () => {
      const asking = await posted({ sessionId: SESSION, midTurn: false, asking: true })
      asking.later(11)
      await settleMail(asking.deps)
      expect(asking.resumed).toEqual([])

      const closed = await posted({ sessionId: SESSION, midTurn: false, asking: false })
      closed.deps.closed = async () => true
      closed.later(11)
      await settleMail(closed.deps)
      expect(closed.resumed).toEqual([])

      const foreign = await relay({ sessionId: SESSION, midTurn: false, asking: false })
      const text = '<even-keel-message id="41">\nNot ours.\n</even-keel-message>'
      foreign.deps.unanswered = () => [{ task: 'ABC-1', sessionId: SESSION, mail: { id: 'msg_03', text, at: foreign.deps.now().toISOString() } }]
      foreign.later(11)
      await settleMail(foreign.deps)
      expect(foreign.resumed).toEqual([])
    })
  })

  describe('a turn that ended on a background command (BTN-1942)', () => {
    /** The session counts as mid-turn while its command runs, but its hooks ask no more until the next turn. */
    async function shell(told: (prompt: string) => Promise<boolean> = async () => true) {
      const setup = await relay({ sessionId: SESSION, midTurn: true, asking: false, shell: true })
      const prompts: string[] = []
      setup.deps.tell = async (task, sessionId, prompt) => {
        prompts.push(`${task} ${sessionId} ${prompt}`)
        return told(prompt)
      }
      return { ...setup, prompts }
    }

    it('tells it the messages at once, all in one prompt, with no stop and no grace', async () => {
      const { deps, mailbox, prompts, resumed, log, changes } = await shell()
      mailbox.post('ABC-1', SESSION, 'one', [])
      mailbox.post('ABC-1', SESSION, 'two', [])
      await settleMail(deps)
      expect(resumed).toEqual([])
      expect(prompts).toHaveLength(1)
      expect(prompts[0]).toMatch(new RegExp(`^ABC-1 ${SESSION} [\\s\\S]*one[\\s\\S]*two`))
      expect(mailbox.of(SESSION).map((mail) => [mail.fate, mail.event])).toEqual([
        ['delivered', 'resume'],
        ['delivered', 'resume'],
      ])
      expect(log.join('\n')).toContain('waits on its background command')
      expect(changes()).toBe(1)
    })

    it('leaves the messages waiting, tried once, when the session does not take them', async () => {
      const { deps, mailbox, prompts, log } = await shell(async () => false)
      mailbox.post('ABC-1', SESSION, 'one', [])
      await settleMail(deps)
      await settleMail(deps)
      expect(prompts).toHaveLength(1)
      expect(mailbox.waiting().map((mail) => mail.text)).toEqual(['one'])
      expect(await mailFor(deps, SESSION, 'Stop')).not.toBeNull()
      expect(log.join('\n')).toContain('did not take')
    })

    it('leaves them waiting when telling it throws', async () => {
      const { deps, mailbox } = await shell(async () => {
        throw new Error('link down')
      })
      mailbox.post('ABC-1', SESSION, 'one', [])
      await settleMail(deps)
      expect(mailbox.waiting()).toHaveLength(1)
    })

    it('gives them back when the task is over for the chain', async () => {
      const { deps, mailbox, prompts } = await shell()
      deps.closed = async () => true
      mailbox.post('ABC-1', SESSION, 'one', [])
      await settleMail(deps)
      expect(prompts).toEqual([])
      expect(mailbox.of(SESSION).map((mail) => [mail.fate, mail.reason])).toEqual([['returned', 'closed']])
    })

    it('waits for the hooks when the relay cannot tell a session', async () => {
      const { deps, mailbox, later } = await relay({ sessionId: SESSION, midTurn: true, asking: false, shell: true })
      mailbox.post('ABC-1', SESSION, 'one', [])
      later(60)
      await settleMail(deps)
      expect(mailbox.waiting()).toHaveLength(1)
    })
  })
})

describe('mailFor', { timeout: 30_000 }, () => {
  it('gives the hook what waits, with the lead of its event, and nothing the second time', async () => {
    const { deps, mailbox, changes } = await relay({ sessionId: SESSION, midTurn: true, asking: false })
    const { id } = mailbox.post('ABC-1', SESSION, 'Use the other parser.', [])
    const delivery = (await mailFor(deps, SESSION, 'Stop'))!
    expect(delivery.message).toContain(`<even-keel-message id="${id}">`)
    expect(delivery.message).toContain('Use the other parser.')
    expect(changes()).toBe(0)
    expect(mailbox.of(SESSION)[0]?.fate).toBe('waiting')
    delivery.finish(true)
    delivery.finish(false)
    expect(changes()).toBe(1)
    expect(await mailFor(deps, SESSION, 'PostToolUse')).toBeNull()
    expect(mailbox.listens(SESSION)).toBe(true)
  })

  it('releases only the failed response and ignores its late finish after another hook takes the mail', async () => {
    const { deps, mailbox, changes } = await relay({ sessionId: SESSION, midTurn: true, asking: false })
    mailbox.post('ABC-1', SESSION, 'one', [])
    const first = (await mailFor(deps, SESSION, 'PreToolUse'))!
    expect(await mailFor(deps, SESSION, 'Stop')).toBeNull()
    first.finish(false)
    const next = (await mailFor(deps, SESSION, 'PostToolUse'))!
    first.finish(true)
    expect(await mailFor(deps, SESSION, 'Stop')).toBeNull()
    expect(mailbox.of(SESSION)[0]?.fate).toBe('waiting')
    expect(changes()).toBe(0)
    next.finish(true)
    expect(mailbox.of(SESSION)[0]?.event).toBe('PostToolUse')
    expect(changes()).toBe(1)
  })
})
