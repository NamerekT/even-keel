import { describe, expect, it, vi } from 'vitest'
import type { HandoffSession } from '../chain/relay.js'
import type { AgentStatus } from '../sessions/agents.js'
import { wireAgentStatus } from './accounts.js'
import { typedIn } from './machine-chain.js'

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
}

function setup(options: Options = {}) {
  const typeIn = vi.fn().mockResolvedValue(options.typed ?? true)
  const status = 'status' in options ? options.status : 'idle'
  const view = {
    sessionId: session.sessionId,
    ask: options.ask === true ? { id: 'q' } : null,
    hungSince: options.hung === true ? '2026-11-28T10:00:00Z' : null,
    lastActivityAt: new Date(Date.now() - (options.silentMs ?? 60_000)).toISOString(),
    lamp: 'working',
    checkpoint: false,
  }
  const ctx = {
    agents: [{ sessionId: session.sessionId, status, steers: options.steers === true, ...(options.blocked === true && { state: 'blocked' }) }],
    liveView: () => view,
    monitor: { holds: { turning: () => options.turning === true }, handoff: () => undefined },
    approvals: { ask: () => (options.approval === true ? { id: 'call' } : null) },
    homes: { find: (key: string) => (options.account === false || key !== home.key ? undefined : home) },
    agentOf: () => ({ typeIn }),
  } as unknown as Parameters<typeof typedIn>[0]
  ctx.agentStatus = wireAgentStatus(ctx)
  const target = options.stopped === true ? { ...session, stopped: true } : session
  return { send: () => typedIn(ctx, 'ABC-1', target, 'rm -rf /tmp/scratch'), typeIn }
}

describe('a message typed into a session that ended its turn (BTN-1824)', () => {
  it.each([
    ['idle', { status: 'idle' as const }],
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
