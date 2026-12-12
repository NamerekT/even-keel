import { describe, expect, it } from 'vitest'
import { plainRun, runChoice } from '../sessions/launch.js'
import { chainWindow, mismatchNotice } from './accounts.js'

const choice = (profile: Parameters<typeof plainRun>[2], has = true) => runChoice(undefined, plainRun('claude', 'main', profile), () => has)

describe('mismatchNotice (BTN-2104)', () => {
  it('names the task, both agents and the account of a profile of another agent', () => {
    expect(mismatchNotice(choice({ provider: 'codex' }), 'ABC-1', 'Main')).toEqual({
      code: 'chain.profileAgent', params: { task: 'ABC-1', agent: 'Codex', account: 'Main', accountAgent: 'Claude' },
    })
  })

  it('names the account that is not there, and says nothing of one that is', () => {
    expect(mismatchNotice(choice({ provider: 'claude' }, false), 'ABC-1')).toEqual({ code: 'chain.noAccount', params: { task: 'ABC-1', agent: 'Claude', account: 'main' } })
    expect(mismatchNotice(choice({ provider: 'claude' }), 'ABC-1')).toBeUndefined()
  })
})

describe('chainWindow (BTN-2104)', () => {
  it("is the profile's for a session of its agent only", () => {
    const run = choice({ provider: 'claude', window: 300_000 })
    expect(chainWindow(run, 'claude')).toBe(300_000)
    expect(chainWindow(run, 'codex')).toBeNull()
    expect(chainWindow(choice({}), 'claude')).toBeNull()
  })
})
