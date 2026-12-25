import { describe, expect, it, vi } from 'vitest'
import type { HandoffSession } from '../chain/relay.js'
import type { AgentStatus } from '../sessions/agents.js'
import { memoryMailbox } from '../sessions/mailbox.fixture.js'
import { wireAgentStatus } from './accounts.js'
import { toldWaiting, typedIn } from './machine-chain.js'

const home = { key: 'test', dir: '/accounts/test', agent: 'claude', global: false }
const session = { agentId: '0123abcd', sessionId: '0123abcd-session', account: 'test', cwd: '/worktree', stopped: false } as HandoffSession

interface Options {
  /** The daemon's own status of the session, as `sessions/<pid>.json` has it. */
  status?: AgentStatus | undefined
  blocked?: boolean
  turning?: boolean
  silentMs?: number
  stopped?: boolean
  steers?: boolean
  ask?: boolean
  hung?: boolean
  approval?: boolean
  typed?: boolean
  account?: boolean
  asleep?: boolean
}

function setup(options: Options = {}) {
  const typeIn = vi.fn().mockResolvedValue(options.typed ?? true)
  const told = vi.fn<(sessionId: string, text: string) => Promise<void>>().mockResolvedValue()
  const mailbox = memoryMailbox(() => new Date())
  const status = 'status' in options ? options.status : 'idle'
  const view = {
    sessionId: session.sessionId,
    ask: options.ask === true ? { id: 'q' } : null,
    hungSince: options.hung === true ? '2026-11-28T10:00:00Z' : null,
    lastActivityAt: new Date(Date.now() - (options.silentMs ?? 60_000)).toISOString(),
    lamp: 'working',
    ...(options.asleep === true && { wake: { at: new Date(Date.now() + 12 * 60_000).toISOString() } }),
    checkpoint: false,
  }
  const ctx = {
    agents: [{ sessionId: session.sessionId, status, steers: options.steers === true, ...(options.blocked === true && { state: 'blocked' }) }],
    liveView: () => view,
    monitor: { holds: { turning: () => options.turning === true }, handoff: () => undefined },
    approvals: { ask: () => (options.approval === true ? { id: 'call' } : null) },
    homes: { find: (key: string) => (options.account === false || key !== home.key ? undefined : home) },
    agentOf: () => ({ typeIn }),
    inboxes: { knows: () => true, tell: told },
    mailbox,
    configStore: { current: { language: 'en' } },
    promptLanguage: () => 'en',
  } as unknown as Parameters<typeof typedIn>[0]
  ctx.agentStatus = wireAgentStatus(ctx)
  const target = options.stopped === true ? { ...session, stopped: true } : session
  return {
    send: () => typedIn(ctx, 'ABC-1', target, 'rm -rf /tmp/scratch'),
    tell: () => toldWaiting(ctx, 'ABC-1', target, 'Smaller font, please'),
    typeIn, told, mailbox,
  }
}

describe('a message typed into a session that ended its turn (BTN-1824)', () => {
  it.each([
    ['idle', { status: 'idle' as const }],
    // Its lamp says `working` till its alarm, but the message does not wait for it (BTN-2462).
    ['asleep until its own alarm', { status: 'idle' as const, asleep: true }],
    // The chain's own status takes such a session for busy for an hour (`turnStatus`): the daemon's says the turn ended (BTN-1842).
    ['whose turn ended on a background command', { status: 'shell' as const }],
    ['on a background command taken for hung', { status: 'shell' as const, silentMs: 2 * 60 * 60_000 }],
  ])('goes through the agent for a session %s', async (_, options) => {
    using _log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const { send, typeIn } = setup(options)
    await expect(send()).resolves.toBe(true)
    expect(typeIn).toHaveBeenCalledExactlyOnceWith(home, expect.objectContaining({ agentId: session.agentId }), 'rm -rf /tmp/scratch')
  })

  it.each([
    ['mid-turn', { status: 'busy' as const }],
    ['waiting', { status: 'waiting' as const }],
    ['on a background command that waits on the user', { status: 'shell' as const, blocked: true }],
    ['on a background command just resumed', { status: 'shell' as const, turning: true }],
    ['just resumed', { turning: true }],
    ['of an unknown status', { status: undefined }],
    ['stopped', { stopped: true }],
    ['that steers', { steers: true }],
    ['on a question', { ask: true }],
    ['hung', { hung: true }],
    ['on a permission dialog', { approval: true }],
    ['of an account not on the machine', { account: false }],
  ])('is not tried for a session %s', async (_, options) => {
    const { send, typeIn } = setup(options)
    await expect(send()).resolves.toBe(false)
    expect(typeIn).not.toHaveBeenCalled()
  })

  it('leaves the message to the next way when the agent cannot type it', async () => {
    const { send } = setup({ typed: false })
    await expect(send()).resolves.toBe(false)
  })
})

// The CLI hands an inbox message over as another session's, and a model may drop it as not its user's (ASD-60).
describe('a chat message to a session mid-turn (BTN-1923)', () => {
  it('is left to the hooks for a turn at work: neither typed in nor written into the inbox', async () => {
    const { tell, typeIn, told, mailbox } = setup({ status: 'busy' })
    await expect(tell()).resolves.toBe(false)
    expect(typeIn).not.toHaveBeenCalled()
    expect(told).not.toHaveBeenCalled()
    expect(mailbox.waiting()).toEqual([])
  })

  it('is typed in by the daemon for a turn on a background command', async () => {
    using _log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const { tell, typeIn, told } = setup({ status: 'shell' })
    await expect(tell()).resolves.toBe(true)
    expect(typeIn).toHaveBeenCalledExactlyOnceWith(home, expect.objectContaining({ agentId: session.agentId }), 'Smaller font, please')
    expect(told).not.toHaveBeenCalled()
  })

  it('goes into the inbox of a turn on a background command when the daemon cannot type it', async () => {
    using _log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const { tell, told, mailbox } = setup({ status: 'shell', typed: false })
    await expect(tell()).resolves.toBe(true)
    expect(told).toHaveBeenCalledExactlyOnceWith(session.sessionId, expect.stringContaining('Smaller font, please'))
    expect(mailbox.delivered(session.sessionId).map((mail) => mail.text)).toEqual(['Smaller font, please'])
  })
})
