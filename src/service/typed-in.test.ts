import { describe, expect, it, vi } from 'vitest'
import type { HandoffSession } from '../chain/relay.js'
import type { AgentStatus } from '../sessions/agents.js'
import { typedIn } from './machine-chain.js'

const home = { key: 'test', dir: '/accounts/test', agent: 'claude', global: false }
const session = { agentId: '0123abcd', sessionId: '0123abcd-session', account: 'test', cwd: '/worktree', stopped: false } as HandoffSession

function setup(options: { status?: AgentStatus | undefined; stopped?: boolean; steers?: boolean; ask?: boolean; hung?: boolean; approval?: boolean; typed?: boolean; account?: boolean } = {}) {
  const typeIn = vi.fn().mockResolvedValue(options.typed ?? true)
  const ctx = {
    agents: [{ sessionId: session.sessionId, steers: options.steers === true }],
    liveView: () => ({ sessionId: session.sessionId, ask: options.ask === true ? { id: 'q' } : null, hungSince: options.hung === true ? '2026-11-28T10:00:00Z' : null }),
    approvals: { ask: () => (options.approval === true ? { id: 'call' } : null) },
    agentStatus: () => ('status' in options ? options.status : 'idle'),
    homes: { find: (key: string) => (options.account === false || key !== home.key ? undefined : home) },
    agentOf: () => ({ typeIn }),
  } as unknown as Parameters<typeof typedIn>[0]
  const target = options.stopped === true ? { ...session, stopped: true } : session
  return { send: () => typedIn(ctx, 'ABC-1', target, 'rm -rf /tmp/scratch'), typeIn }
}

describe('a message typed into a session that ended its turn (BTN-1824)', () => {
  it.each(['idle', 'shell'] as const)('goes through the agent for a session %s', async (status) => {
    using _log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const { send, typeIn } = setup({ status })
    await expect(send()).resolves.toBe(true)
    expect(typeIn).toHaveBeenCalledExactlyOnceWith(home, expect.objectContaining({ agentId: session.agentId }), 'rm -rf /tmp/scratch')
  })

  it.each([
    ['mid-turn', { status: 'busy' as const }],
    ['waiting', { status: 'waiting' as const }],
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
