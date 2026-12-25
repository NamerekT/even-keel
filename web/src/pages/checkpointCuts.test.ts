import { describe, expect, it } from 'vitest'
import { checkpointCuts, liveClaudeWindow } from './checkpointCuts.js'

const shares = { first: 72, late: 85, hard: 95 }
const none = { shareFirst: null, shareLate: null, shareHard: null }

describe('checkpointCuts', () => {
  it('names the threshold in force for each share past the compaction margin', () => {
    expect(checkpointCuts(250_000, shares)).toEqual({ shareFirst: 173_000, shareLate: 173_000, shareHard: 173_000 })
    expect(checkpointCuts(200_000, shares)).toEqual({ shareFirst: 126_000, shareLate: 126_000, shareHard: 126_000 })
  })

  it('leaves a share below the margin alone', () => {
    expect(checkpointCuts(250_000, { first: 65, late: 80, hard: 90 })).toEqual({ shareFirst: null, shareLate: 173_000, shareHard: 173_000 })
  })

  it("says nothing where the plugin's own late and hard thresholds come first anyway", () => {
    expect(checkpointCuts(400_000, shares)).toEqual(none)
    expect(checkpointCuts(1_000_000, shares)).toEqual(none)
  })

  it('names the first threshold on a large window too: it has no context size of its own to come before (BTN-2436)', () => {
    expect(checkpointCuts(400_000, { first: 90, late: 92, hard: 95 })).toEqual({ ...none, shareFirst: 323_000 })
  })

  it('says nothing while the window or a share is not known', () => {
    expect(checkpointCuts(null, shares)).toEqual(none)
    expect(checkpointCuts(undefined, shares)).toEqual(none)
    expect(checkpointCuts(250_000, undefined)).toEqual(none)
  })
})

describe('liveClaudeWindow', () => {
  const session = (task: string, contextWindow: number | null, agent = 'claude') => ({ task, agent, contextWindow })
  const tasks = [
    { id: 'ABC-1', project: 'a' },
    { id: 'XYZ-1', project: 'x' },
  ]

  it('takes the largest, so the threshold named holds for every session', () => {
    expect(liveClaudeWindow([session('ABC-1', 200_000), session('XYZ-1', 250_000)], tasks, () => true)).toBe(250_000)
  })

  it("takes neither another agent's window nor one of a project left out", () => {
    const sessions = [session('ABC-1', 250_000), session('ABC-1', 400_000, 'codex'), session('XYZ-1', 1_000_000), session('ABC-1', null)]
    expect(liveClaudeWindow(sessions, tasks, (project) => project === 'a')).toBe(250_000)
  })

  it('is unknown without a session that tells it', () => {
    expect(liveClaudeWindow([session('ABC-1', null), session('GONE-1', 250_000)], tasks, () => true)).toBeNull()
  })
})
