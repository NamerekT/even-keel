import { describe, expect, it } from 'vitest'
import type { MachineFacts } from '../machine/facts.js'
import { allSessions, pageReads } from '../machine/page.js'
import type { SessionView } from '../state.js'
import { taskRunLabel } from './account-packages.js'

const view = (task: string, sessionId: string, agent: string, model: string | null, lamp: SessionView['lamp']): SessionView =>
  ({ task, sessionId, agent, model, lamp }) as unknown as SessionView

const facts = (sessions: SessionView[]): MachineFacts =>
  ({ sessions: Object.fromEntries(sessions.map((each) => [each.sessionId, each])) }) as unknown as MachineFacts

describe('taskRunLabel (BTN-1928)', () => {
  it('names the run of a task whose session works on a machine elsewhere', () => {
    const own = pageReads(() => facts([view('ASD-74', 'here', 'claude', 'claude-opus-5-5', 'working')]))
    const elsewhere = pageReads(() => facts([view('ASD-71', 'there', 'opencode', 'opencode/big-pickle', 'working')]))
    const reads = allSessions(() => [own, elsewhere])
    expect(taskRunLabel(reads.sessions(), 'ASD-71')).toBe('OpenCode | opencode/big-pickle')
    expect(taskRunLabel(reads.sessions(), 'ASD-74')).toBe('Claude | claude-opus-5-5')
  })

  it("takes the task's live session over a finished one, and a finished one when none lives", () => {
    const sessions = [view('ASD-71', 'old', 'claude', 'claude-opus-5-5', 'finished'), view('ASD-71', 'new', 'codex', 'gpt-6.1-sol', 'working')]
    expect(taskRunLabel(sessions, 'ASD-71')).toBe('Codex | gpt-6.1-sol')
    expect(taskRunLabel(sessions.slice(0, 1), 'ASD-71')).toBe('Claude | claude-opus-5-5')
  })

  it('names no run for a task without a session', () => {
    expect(taskRunLabel([view('ASD-74', 'here', 'claude', null, 'working')], 'ASD-71')).toBeNull()
    expect(taskRunLabel([view('ASD-74', 'here', 'claude', null, 'working')], 'ASD-74')).toBe('Claude')
  })
})
