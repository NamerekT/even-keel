import { describe, expect, it, vi } from 'vitest'
import type { HandoffSession } from '../chain/relay.js'
import { Approvals } from '../sessions/approvals.js'
import { replyPrompt } from '../sessions/ask.js'
import { memoryMailbox } from '../sessions/mailbox.fixture.js'
import { approved } from './machine-chain.js'

const session = { agentId: '0123abcd', sessionId: '0123abcd-session', account: 'test', cwd: '/worktree', stopped: false } as HandoffSession

/** A machine whose session waits to have `rm -rf build` approved; `toHub` — a machine elsewhere, whose hooks ask the hub. */
function setup(toHub: boolean) {
  const approvals = new Approvals({ language: () => 'en', unattended: () => false })
  approvals.poll(session.sessionId, 'Bash', { command: 'rm -rf build' }, 0)
  const mailbox = memoryMailbox(() => new Date())
  const mail = vi.fn<(task: string, sessionId: string, text: string, files: string[]) => void>()
  const ctx = { approvals, mailbox, tell: toHub ? { mail } : {} } as unknown as Parameters<typeof approved>[0]
  const ask = approvals.ask(session.sessionId)!
  const allow = (text: string) => replyPrompt({ from: 'page', answers: { [ask.questions[0]!.question]: 'Allow' }, text, files: [] }, ask, 'en')
  return { ctx, mailbox, mail, allow }
}

describe('the words that come with an allowed call', () => {
  it("wait in the machine's own mailbox on the hub's own machine", () => {
    const { ctx, mailbox, mail, allow } = setup(false)
    expect(approved(ctx, 'ABC-1', session, allow('Only the build folder.'))).toBe(true)
    expect(mailbox.of(session.sessionId)).toEqual([expect.objectContaining({ task: 'ABC-1', text: 'Only the build folder.', fate: 'waiting' })])
    expect(mail).not.toHaveBeenCalled()
  })

  it("go to the hub's mailbox from a machine elsewhere, where its sessions' hooks ask (BTN-1931)", () => {
    const { ctx, mailbox, mail, allow } = setup(true)
    expect(approved(ctx, 'ABC-1', session, allow('Only the build folder.'))).toBe(true)
    expect(mail).toHaveBeenCalledWith('ABC-1', session.sessionId, 'Only the build folder.', [])
    expect(mailbox.of(session.sessionId)).toEqual([])
  })

  it('go nowhere when the call is allowed with no words of the user', () => {
    const { ctx, mailbox, mail, allow } = setup(true)
    expect(approved(ctx, 'ABC-1', session, allow(''))).toBe(true)
    expect(mail).not.toHaveBeenCalled()
    expect(mailbox.of(session.sessionId)).toEqual([])
  })
})
