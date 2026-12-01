import { describe, expect, it } from 'vitest'
import type { AccountStatus } from '../account/model.js'
import type { RateLimits } from '../limits/model.js'
import { LOGIN_METHODS, sessionConfig, writeConfig } from './cli.js'
import { copilotFree } from './support.js'

const status = (providers: string): AccountStatus => ({ loggedIn: true, authMethod: 'oauth', email: null, orgName: null, subscriptionType: providers })
const month = { usedPercentage: 10, resetsAt: '2026-12-01T00:00:00.000Z', left: 45 }
const free: RateLimits = { fiveHour: null, sevenDay: null, month, updatedAt: '2026-11-20T00:00:00.000Z', source: 'api', freePlan: true }

describe('OpenCode on Copilot (BTN-574)', () => {
  it('offers the Copilot sign-in and leaves the provider on in every turn config', () => {
    expect(LOGIN_METHODS.copilot).toEqual(['-p', 'github-copilot', '-m', 'Login with GitHub Copilot'])
    expect(JSON.parse(sessionConfig({}, [], []))).not.toHaveProperty('disabled_providers')
    expect(JSON.parse(writeConfig([]))).not.toHaveProperty('disabled_providers')
  })

  it('holds back only a Copilot-only folder whose answer named the Free plan', () => {
    expect(copilotFree({ agent: 'opencode', status: status('github-copilot'), limits: free })).toBe(true)
    expect(copilotFree({ agent: 'opencode', status: status('github-copilot'), limits: { ...free, pool: 'copilot:octocat', freePlan: undefined } as RateLimits })).toBe(false)
    expect(copilotFree({ agent: 'opencode', status: status('github-copilot'), limits: null })).toBe(false)
    expect(copilotFree({ agent: 'opencode', status: status('github-copilot, openai'), limits: free })).toBe(false)
    expect(copilotFree({ agent: 'copilot', status: status('github-copilot'), limits: free })).toBe(false)
  })
})
