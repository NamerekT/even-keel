import { describe, expect, it, vi } from 'vitest'
import type { HandoffSession } from '../chain/relay.js'
import type { AgentStatus } from '../sessions/agents.js'
import { wireAgentStatus } from './accounts.js'
import { restarts } from './machine-chain.js'

const session = { agentId: '0123abcd', sessionId: '0123abcd-session', account: 'test', cwd: '/worktree', stopped: false } as HandoffSession

function setup(options: { status?: AgentStatus; pending?: boolean; steers?: boolean; ask?: boolean; hung?: boolean; approval?: boolean } = {}) {
  const liveApply = { apply: vi.fn().mockResolvedValue(undefined), pending: () => options.pending ?? true }
  const view = {
    sessionId: session.sessionId,
    ask: options.ask === true ? { id: 'q' } : null,
    hungSince: options.hung === true ? '2026-11-28T10:00:00Z' : null,
    lastActivityAt: new Date(Date.now() - 60_000).toISOString(),
    lamp: 'working',
    checkpoint: false,
  }
  const ctx = {
    agents: [{ sessionId: session.sessionId, status: options.status ?? 'idle', steers: options.steers === true }],
    liveView: () => view,
    monitor: { holds: { turning: () => false }, handoff: () => undefined },
    approvals: { ask: () => (options.approval === true ? { id: 'call' } : null) },
    liveApply,
  } as unknown as Parameters<typeof restarts>[0]
  ctx.agentStatus = wireAgentStatus(ctx)
  return { restarts: (target = session) => restarts(ctx, 'ABC-1', target), liveApply }
}

describe("the user's message into a session whose servers wait for a new process (BTN-2319)", () => {
  it('goes by a stop and a resume between turns, and only then', async () => {
    await expect(setup().restarts()).resolves.toBe(true)
    await expect(setup({ pending: false }).restarts()).resolves.toBe(false)
  })

  it.each([
    ['mid-turn', { status: 'busy' as const }],
    ['on its own background command', { status: 'shell' as const }],
    ['on a question', { ask: true }],
    ['on a call to approve', { approval: true }],
    ['that is hung', { hung: true }],
  ])('never costs a session %s anything', async (_, options) => {
    await expect(setup(options).restarts()).resolves.toBe(false)
  })

  it('leaves a session stopped already to its plain resume', async () => {
    await expect(setup().restarts({ ...session, stopped: true })).resolves.toBe(false)
  })

  it('brings a session that steers to its set on the spot, a failed change tried again', async () => {
    const { restarts: asked, liveApply } = setup({ steers: true })
    await expect(asked()).resolves.toBe(false)
    expect(liveApply.apply).toHaveBeenCalledExactlyOnceWith('ABC-1', true)
  })
})
