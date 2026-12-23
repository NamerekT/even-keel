import { describe, expect, it, vi } from 'vitest'
import type { HandoffSession } from '../chain/relay.js'
import { resumeWith } from './chain.js'

function setup(stopped: boolean) {
  const stopIn = vi.fn()
  const unstop = vi.fn()
  const resumeIn = vi.fn().mockRejectedValue(new Error('thread/resume failed: no rollout found'))
  const home = { key: 'global' }
  const ctx = {
    monitor: { holds: { during: (_id: string, action: () => Promise<string>) => action(), starts: () => {} } },
    approved: () => false,
    homeOf: () => home,
    goOnWith: () => ({ prompt: 'Answer' }),
    liveView: () => undefined,
    agentOf: () => ({ reply: async () => null, unstop }),
    daemons: { prepare: vi.fn() }, stopIn, resumeIn,
  } as unknown as Parameters<typeof resumeWith>[0]
  const session = { sessionId: 'session-1', account: 'global', ...(stopped && { stopped: true }) } as HandoffSession
  return { ctx, home, session, stopIn, unstop }
}

describe('a refused resume (EKR-188)', () => {
  it('takes back the stop it made, so the waiting session takes the next reply', async () => {
    const { ctx, home, session, stopIn, unstop } = setup(false)
    await expect(resumeWith(ctx, 'ABC-1', session, 'Answer')).rejects.toThrow('no rollout found')
    expect(stopIn).toHaveBeenCalledOnce()
    expect(unstop).toHaveBeenCalledExactlyOnceWith(home, session)
  })

  it('leaves a session stopped before the resume stopped', async () => {
    const { ctx, session, stopIn, unstop } = setup(true)
    await expect(resumeWith(ctx, 'ABC-1', session, 'Answer')).rejects.toThrow('no rollout found')
    expect(stopIn).not.toHaveBeenCalled()
    expect(unstop).not.toHaveBeenCalled()
  })

  it('still fails with the resume error when taking back the stop fails', async () => {
    const { ctx, session, unstop } = setup(false)
    unstop.mockRejectedValue(new Error('disk full'))
    await expect(resumeWith(ctx, 'ABC-1', session, 'Answer')).rejects.toThrow('no rollout found')
  })
})
