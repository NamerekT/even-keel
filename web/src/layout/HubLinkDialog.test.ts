import { describe, expect, it } from 'vitest'
import type { AccountEntry } from '../../../src/account/model.js'
import { hubLinkOptions, hubLinkPick } from './HubLinkDialog.js'

const entry = (key: string, agent: AccountEntry['agent'], email: string | null): AccountEntry => ({
  key, name: null, agent, global: false, error: null, loginExpiresAt: null, needsLogin: false, sessions: [], projects: [],
  removing: false, configPending: false, apiKey: false, limits: null, usage: { state: 'ok', reason: null, since: null },
  status: { loggedIn: true, authMethod: 'claude.ai', email, orgName: null, subscriptionType: null },
})

describe('hubLinkOptions', () => {
  it("offers the hub's accounts of the folder's agent, one with another known e-mail marked as not linkable (EKR-170)", () => {
    const hub = [entry('john', 'claude', 'John@example.com'), entry('jane', 'claude', 'jane@example.com'), entry('keyed', 'claude', null), entry('free', 'opencode', null)]
    expect(hubLinkOptions(entry('folder', 'claude', 'john@example.com'), hub).map((each) => [each.entry.key, each.other])).toEqual([
      ['john', false], ['jane', true], ['keyed', false],
    ])
  })

  it('marks nothing when the folder has no e-mail', () => {
    const hub = [entry('john', 'claude', 'john@example.com')]
    expect(hubLinkOptions(entry('folder', 'claude', null), hub).map((each) => each.other)).toEqual([false])
  })
})

describe('hubLinkPick', () => {
  const named = (key: string, name: string | null): AccountEntry => ({ ...entry(key, 'opencode', null), name })
  const hub = [named('opencode', 'OpenCode Zen'), named('opencode-2', 'OpenCode Copilot'), named('opencode-3', 'Team')]

  it('picks the hub account the folder runs now (EKR-176)', () => {
    const options = hubLinkOptions(named('folder', 'Team'), hub)
    expect(hubLinkPick(named('folder', 'Team'), options, 'opencode-2')).toBe('opencode-2')
  })

  it("picks the hub account of the folder's name when it runs none", () => {
    const options = hubLinkOptions(named('folder', 'OpenCode Copilot'), hub)
    expect(hubLinkPick(named('folder', 'OpenCode Copilot'), options, null)).toBe('opencode-2')
  })

  it('picks nothing rather than the first account', () => {
    expect(hubLinkPick(named('folder', 'Other'), hubLinkOptions(named('folder', 'Other'), hub), null)).toBeNull()
    expect(hubLinkPick(named('folder', null), hubLinkOptions(named('folder', null), [named('nameless', null)]), null)).toBeNull()
  })

  it('never picks an account signed in elsewhere', () => {
    const folder = entry('folder', 'claude', 'john@example.com')
    const options = hubLinkOptions(folder, [entry('jane', 'claude', 'jane@example.com')])
    expect(hubLinkPick(folder, options, 'jane')).toBeNull()
  })
})
