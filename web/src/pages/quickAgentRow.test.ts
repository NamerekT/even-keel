import { describe, expect, it } from 'vitest'
import type { EvenKeelState } from '../../../src/state.js'
import { t } from '../i18n/index.js'
import { quickRows } from './SetupStart.js'
import type { AgentPick } from './setupSteps.js'

const signIn = (agent: string, key: string, email: string) => ({ key, agent, status: { loggedIn: true, authMethod: 'claude.ai', email, orgName: null, subscriptionType: 'max' } })

function state(cliSignIns?: ReturnType<typeof signIn>[]): EvenKeelState {
  return {
    config: { shared: { defaultGit: null, accounts: {}, provider: 'claude' } },
    git: undefined,
    cliCopies: { claude: { source: 'system', system: true, installed: '2.1.332' } },
    account: { accounts: [], missing: [], ...(cliSignIns !== undefined && { cliSignIns }) },
    tally: null,
  } as unknown as EvenKeelState
}

const agentRow = (from: EvenKeelState, asks: string[], pick: AgentPick | null) => quickRows(from, asks as never, pick).find((row) => row.step === 'agent')!
const words = t.setup.start.rows

describe("Quick's agent row with the CLI's own sign-in (BTN-1939)", () => {
  it('shows the sign-in Quick takes with a check, the shared limits and "Change"', () => {
    const row = agentRow(state([signIn('claude', 'global', 'john@example.com')]), [], { provider: 'claude', key: 'global', adopt: true })
    expect(row).toEqual({ step: 'agent', value: 'Claude Code 2.1.332', aside: words.cliSignIn('john@example.com'), note: words.cliShares('Claude Code'), change: true, ask: null })
  })

  it('names the sign-in as one step once the agent is left to the person', () => {
    const row = agentRow(state([signIn('claude', 'global', 'john@example.com')]), ['agent'], null)
    expect(row).toMatchObject({ value: 'Claude Code 2.1.332', aside: words.cliAdd('john@example.com'), ask: 1 })
    expect(row.change).toBeUndefined()
  })

  it('names the agents with a sign-in when there are several, and says it is looking before the check answers', () => {
    const several = agentRow(state([signIn('claude', 'global', 'john@example.com'), signIn('codex', 'codex', 'jane@example.com')]), ['agent'], null)
    expect(several).toMatchObject({ value: words.cliSeveral('Claude Code, Codex'), aside: words.cliPick, ask: 1 })
    expect(agentRow(state(), ['agent'], null)).toMatchObject({ value: words.checkingCli, ask: 1 })
    expect(agentRow(state([]), ['agent'], null)).toMatchObject({ value: words.agentNone, aside: words.agentSignIn })
  })
})
