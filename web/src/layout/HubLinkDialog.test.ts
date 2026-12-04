import { describe, expect, it } from 'vitest'
import type { AccountEntry } from '../../../src/account/model.js'
import { hubLinkOptions } from './HubLinkDialog.js'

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
