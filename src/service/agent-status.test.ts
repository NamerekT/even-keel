import { expect, it } from 'vitest'
import type { AgentStatus } from '../sessions/agents.js'
import { permissionAsk } from '../sessions/permission.js'
import { wireAgentStatus } from './accounts.js'

function statusOf(status: AgentStatus, permission: boolean, turning = false): AgentStatus | undefined {
  const ask = permission ? permissionAsk('perm:session-1:call:0', 'Bash', { command: 'npm publish' }, 'en') : null
  const view = { sessionId: 'session-1', ask, lastActivityAt: new Date().toISOString(), lamp: 'waiting', checkpoint: false }
  const ctx = {
    agents: [{ sessionId: 'session-1', status }],
    liveView: () => view,
    monitor: { holds: { turning: () => turning }, handoff: () => undefined },
  } as unknown as Parameters<typeof wireAgentStatus>[0]
  return wireAgentStatus(ctx)('ABC-1')
}

it('takes a session shown with a call to approve for waiting while the list of agents still has it busy (BTN-2132)', () => {
  expect(statusOf('busy', true)).toBe('waiting')
  expect(statusOf('shell', true)).toBe('waiting')
  expect(statusOf('busy', false)).toBe('busy')
})

it('counts it as mid-turn once the call is answered', () => {
  expect(statusOf('waiting', true, true)).toBe('busy')
})
