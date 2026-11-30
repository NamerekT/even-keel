import { describe, expect, it } from 'vitest'
import type { CliCopyView } from '../../../src/agent/cli-state.js'
import {
  accountShortName,
  agentReady,
  gitChoice,
  gitDownload,
  gitReady,
  gitStepReady,
  gitYesToKeep,
  profileShortName,
  quickAgent,
  quickAsks,
  quickGit,
  quickPassed,
  advancedPassed,
  setupMode,
  setupStep,
  setupSteps,
  setupStop,
  stepAnswered,
  stepBeside,
  stepPath,
  type SetupFacts,
} from './setupSteps.js'

const NOTHING: SetupFacts = { defaultGit: null, git: undefined, agentReady: false, agentPick: null, profiles: 0, tally: null, passed: [] }
const ANSWERED: SetupFacts = {
  defaultGit: false,
  git: undefined,
  agentReady: true,
  agentPick: null,
  profiles: 0,
  tally: null,
  passed: ['advanced', 'tracker', 'updates', 'stats'],
}

describe('stepAnswered', () => {
  it('takes a step as answered by its own setting (BTN-1023)', () => {
    expect(stepAnswered('start', NOTHING)).toBe(false)
    expect(stepAnswered('start', { ...NOTHING, passed: ['quick'] })).toBe(true)
    expect(stepAnswered('start', { ...NOTHING, passed: ['advanced'] })).toBe(true)
    expect(stepAnswered('tracker', { ...NOTHING, profiles: 1 })).toBe(true)
    expect(stepAnswered('stats', { ...NOTHING, tally: 'local' })).toBe(true)
  })

  it('takes a skip kept in setupPassed as an answer, so the step is not offered again', () => {
    expect(stepAnswered('tracker', NOTHING)).toBe(false)
    expect(stepAnswered('tracker', { ...NOTHING, passed: ['tracker'] })).toBe(true)
    expect(stepAnswered('stats', { ...NOTHING, passed: ['stats'] })).toBe(true)
    expect(stepAnswered('git', { ...NOTHING, passed: ['git'] })).toBe(true)
  })

  it('takes the update check as answered only once gone past: on is its default, not an answer', () => {
    expect(stepAnswered('updates', NOTHING)).toBe(false)
    expect(stepAnswered('updates', { ...NOTHING, passed: ['updates'] })).toBe(true)
  })

  it('takes Git as answered by No, or by Yes with git ready, never by the Yes shown in advance', () => {
    expect(stepAnswered('git', { ...NOTHING, defaultGit: false })).toBe(true)
    expect(stepAnswered('git', { ...NOTHING, defaultGit: true, git: READY })).toBe(true)
    expect(stepAnswered('git', { ...NOTHING, defaultGit: true, git: ABSENT })).toBe(false)
    expect(stepAnswered('git', { ...NOTHING, defaultGit: null, git: READY })).toBe(false)
  })

  it('takes the agent as answered only with an account to run on, and no skip stands for it', () => {
    expect(stepAnswered('agent', { ...NOTHING, passed: ['git', 'tracker', 'updates', 'stats'] })).toBe(false)
    expect(stepAnswered('agent', { ...NOTHING, agentReady: true })).toBe(true)
  })
})

describe('setupStop', () => {
  it('names the first step without an answer', () => {
    expect(setupStop(NOTHING)).toBe('start')
    expect(setupStop({ ...ANSWERED, agentReady: false })).toBe('agent')
    expect(setupStop({ ...ANSWERED, passed: ['advanced', 'stats'] })).toBe('tracker')
  })

  it("goes over Quick's line only: the steps it closed itself are not asked (BTN-1885)", () => {
    const quick: SetupFacts = { ...NOTHING, defaultGit: true, git: READY, passed: ['quick', 'git', 'tracker', 'updates', 'stats'] }
    expect(setupStop(quick)).toBe('agent')
    expect(setupStop({ ...quick, agentReady: true })).toBeNull()
  })

  it('is null once every step has its answer: the project wizard is next', () => {
    expect(setupStop(ANSWERED)).toBeNull()
  })
})

describe('gitReady', () => {
  it('goes on once git is installed and has a name and an e-mail to commit with (BTN-731)', () => {
    expect(gitReady({ version: '2.47.1', name: 'John Doe', email: 'john@example.com' })).toBe(true)
    expect(gitReady({ version: '2.47.1', name: null, email: 'john@example.com' })).toBe(false)
    expect(gitReady({ version: '2.47.1', name: 'John Doe', email: null })).toBe(false)
    expect(gitReady({ version: null, name: null, email: null })).toBe(false)
  })

  it('holds the step until the service has read git', () => {
    expect(gitReady(undefined)).toBe(false)
  })
})

const READY = { version: '2.47.1', name: 'John Doe', email: 'john@example.com' }
const ABSENT = { version: null, name: null, email: null }

describe('gitChoice', () => {
  it('shows the answer once given, whether git starts or not (BTN-886)', () => {
    expect(gitChoice(false, READY)).toBe(false)
    expect(gitChoice(true, ABSENT)).toBe(true)
  })

  it('picks "Yes" before an answer when git starts, nothing when it does not or is not read yet', () => {
    expect(gitChoice(null, READY)).toBe(true)
    expect(gitChoice(null, { ...READY, name: null, email: null })).toBe(true)
    expect(gitChoice(null, ABSENT)).toBe(null)
    expect(gitChoice(null, undefined)).toBe(null)
  })
})

describe('gitYesToKeep', () => {
  it('has "Next" write the "Yes" shown before an answer (BTN-886)', () => {
    expect(gitYesToKeep(null, READY, false)).toBe(true)
  })

  it('writes nothing after a pick: the first "No" stays "No" (BTN-1034)', () => {
    expect(gitYesToKeep(null, READY, true)).toBe(false)
  })

  it('writes nothing once an answer is kept or without git', () => {
    expect(gitYesToKeep(false, READY, false)).toBe(false)
    expect(gitYesToKeep(true, READY, false)).toBe(false)
    expect(gitYesToKeep(null, ABSENT, false)).toBe(false)
  })
})

describe('gitStepReady', () => {
  it('goes on at once without git, even when git does not start (BTN-886)', () => {
    expect(gitStepReady(false, ABSENT)).toBe(true)
    expect(gitStepReady(false, undefined)).toBe(true)
  })

  it('with git, waits for git with a name and an e-mail', () => {
    expect(gitStepReady(true, READY)).toBe(true)
    expect(gitStepReady(true, ABSENT)).toBe(false)
    expect(gitStepReady(null, READY)).toBe(true)
    expect(gitStepReady(null, { ...READY, email: null })).toBe(false)
  })

  it('holds the step while nothing is picked', () => {
    expect(gitStepReady(null, ABSENT)).toBe(false)
  })
})

describe('gitDownload', () => {
  it('links the git download page of the service machine’s platform (EKR-54)', () => {
    expect(gitDownload('win32')).toBe('https://git-scm.com/download/win')
    expect(gitDownload('darwin')).toBe('https://git-scm.com/download/mac')
    expect(gitDownload('linux')).toBe('https://git-scm.com/download/linux')
  })
})

describe('setupStep', () => {
  it('reads the step of the address, the first one where it names none it knows', () => {
    expect(setupStep(new URLSearchParams('step=tracker'))).toBe('tracker')
    expect(setupStep(new URLSearchParams('step=stats&db=server'))).toBe('stats')
    expect(setupStep(new URLSearchParams('step=service'))).toBe('start')
    expect(setupStep(new URLSearchParams('step=phone'))).toBe('start')
    expect(setupStep(new URLSearchParams(''))).toBe('start')
  })
})

describe('stepBeside', () => {
  it("goes through Advanced's steps from Start to the stats", () => {
    expect(stepBeside('start', 1)).toBe('git')
    expect(stepBeside('git', 1)).toBe('agent')
    expect(stepBeside('updates', 1)).toBe('stats')
    expect(stepBeside('stats', 1)).toBeNull()
    expect(stepBeside('start', -1)).toBeNull()
    expect(stepBeside('agent', -1)).toBe('git')
  })

  it('goes through a line of its own, and has nothing beside a step not on it', () => {
    expect(stepBeside('start', 1, ['start', 'agent'])).toBe('agent')
    expect(stepBeside('agent', 1, ['start', 'agent'])).toBeNull()
    expect(stepBeside('tracker', -1, ['start', 'agent'])).toBeNull()
  })

  it('makes the address of a step', () => {
    expect(stepPath('agent')).toBe('/setup?step=agent')
  })
})

describe('accountShortName', () => {
  it('keeps the part of an e-mail before the at sign, for the line under a done step', () => {
    expect(accountShortName('john.doe@example.com')).toBe('john.doe')
  })

  it('keeps a name that is no e-mail', () => {
    expect(accountShortName('Work')).toBe('Work')
    expect(accountShortName('@handle')).toBe('@handle')
  })
})

describe('profileShortName', () => {
  it('drops the tracker name a profile name starts with, inside that tracker card', () => {
    expect(profileShortName('Huly · example', 'Huly')).toBe('example')
    expect(profileShortName('GitHub · octo-org', 'GitHub')).toBe('octo-org')
  })

  it('keeps a name of its own whole', () => {
    expect(profileShortName('Work tracker', 'Huly')).toBe('Work tracker')
    expect(profileShortName('Huly', 'Huly')).toBe('Huly')
  })
})

describe('agentReady', () => {
  const copy = (source: CliCopyView['source'], status: CliCopyView['status'], system: boolean): CliCopyView =>
    ({ version: '1.0.0', source, status, checkedStatus: status, installable: true, system, received: 0, total: 0, approximate: 0 })
  const signedIn = { missing: [], accounts: [{ key: 'opencode', agent: 'opencode' }] }

  it('lets the setup on once the agent has a CLI to run and an account', () => {
    expect(agentReady('opencode', copy('system', 'missing', true), signedIn, 'opencode')).toBe(true)
    expect(agentReady('opencode', copy('checked', 'ready', false), signedIn, 'opencode')).toBe(true)
  })

  it('counts a copy still downloading as one to run', () => {
    expect(agentReady('opencode', copy('checked', 'downloading', false), signedIn, 'opencode')).toBe(true)
  })

  it('holds it without a CLI: none installed, or the copy missing or failed', () => {
    expect(agentReady('opencode', copy('system', 'missing', false), signedIn, 'opencode')).toBe(false)
    expect(agentReady('opencode', copy('checked', 'missing', true), signedIn, 'opencode')).toBe(false)
    expect(agentReady('opencode', copy('checked', 'failed', true), signedIn, 'opencode')).toBe(false)
  })

  it('holds it without an account of that agent', () => {
    expect(agentReady('opencode', copy('system', 'missing', true), { missing: [], accounts: [] }, 'opencode')).toBe(false)
    expect(agentReady('opencode', copy('system', 'missing', true), { missing: [], accounts: [{ key: 'opencode', agent: 'codex' }] }, 'opencode')).toBe(false)
  })

  it('reads the installed CLI from the accounts without copies', () => {
    expect(agentReady('opencode', undefined, signedIn, 'opencode')).toBe(true)
    expect(agentReady('opencode', undefined, { ...signedIn, missing: ['opencode'] }, 'opencode')).toBe(false)
  })
})

describe('quickAgent', () => {
  const providers = ['claude', 'codex']
  const one = { key: 'global', agent: 'claude' }

  it('picks the one agent ready to run when it has exactly one account (BTN-1885)', () => {
    expect(quickAgent(providers, undefined, { missing: [], accounts: [one] })).toEqual({ provider: 'claude', key: 'global' })
  })

  it('picks nothing with several accounts of one agent or several agents ready', () => {
    expect(quickAgent(providers, undefined, { missing: [], accounts: [one, { key: 'work', agent: 'claude' }] })).toBeNull()
    expect(quickAgent(providers, undefined, { missing: [], accounts: [one, { key: 'codex', agent: 'codex' }] })).toBeNull()
  })

  it('picks nothing without an account or without a CLI, and leaves out an agent that cannot run', () => {
    expect(quickAgent(providers, undefined, { missing: [], accounts: [] })).toBeNull()
    expect(quickAgent(providers, undefined, { missing: ['claude'], accounts: [one] })).toBeNull()
    expect(quickAgent(providers, undefined, { missing: ['codex'], accounts: [one, { key: 'codex', agent: 'codex' }] })).toEqual({ provider: 'claude', key: 'global' })
  })

  const signIn = (agent: string, key: string, plan: string | null = 'max') => ({ key, agent, status: { loggedIn: true, authMethod: 'claude.ai', email: 'john@example.com', orgName: null, subscriptionType: plan } })

  it('takes the one CLI sign-in found when no agent has an account yet (BTN-1939)', () => {
    expect(quickAgent(providers, undefined, { missing: [], accounts: [], cliSignIns: [signIn('claude', 'global')] })).toEqual({ provider: 'claude', key: 'global', adopt: true })
  })

  it('leaves the pick to the person with sign-ins of several agents or on a free plan', () => {
    expect(quickAgent(providers, undefined, { missing: [], accounts: [], cliSignIns: [signIn('claude', 'global'), signIn('codex', 'codex', 'plus')] })).toBeNull()
    expect(quickAgent(providers, undefined, { missing: [], accounts: [], cliSignIns: [signIn('codex', 'codex', 'free')] })).toBeNull()
  })

  it('prefers an account already added, and takes no sign-in of an agent that cannot run', () => {
    expect(quickAgent(providers, undefined, { missing: [], accounts: [{ key: 'codex', agent: 'codex' }], cliSignIns: [signIn('claude', 'global')] })).toEqual({ provider: 'codex', key: 'codex' })
    expect(quickAgent(providers, undefined, { missing: ['claude'], accounts: [], cliSignIns: [signIn('claude', 'global')] })).toBeNull()
    expect(quickAgent(providers, undefined, { missing: [], accounts: [one, { key: 'work', agent: 'claude' }], cliSignIns: [signIn('codex', 'codex')] })).toBeNull()
  })
})

describe('quickGit', () => {
  it('says Yes to git found with a name and an e-mail, No to git not found (BTN-1885)', () => {
    expect(quickGit(null, READY)).toBe(true)
    expect(quickGit(null, ABSENT)).toBe(false)
  })

  it('asks for the name and e-mail when git has none, and asks while git is not read', () => {
    expect(quickGit(null, { ...READY, email: null })).toBe('ask')
    expect(quickGit(null, undefined)).toBe('ask')
  })

  it('keeps a No given, and asks after a Yes given to a git not found', () => {
    expect(quickGit(false, READY)).toBe(false)
    expect(quickGit(true, ABSENT)).toBe('ask')
  })
})

describe('the Quick and Advanced lines', () => {
  const facts: SetupFacts = { ...NOTHING, git: READY, agentPick: { provider: 'claude', key: 'global' } }

  it('leaves nothing between Start and the project when Quick finds git and one agent (BTN-1885)', () => {
    expect(quickAsks(facts)).toEqual([])
    expect(setupSteps(facts)).toEqual(['start'])
  })

  it('shows the steps Quick would leave, on Start before its pick is kept', () => {
    expect(setupSteps({ ...facts, agentPick: null })).toEqual(['start', 'agent'])
    expect(setupSteps({ ...facts, git: { ...READY, name: null } })).toEqual(['start', 'git'])
  })

  it('keeps the steps Quick left once picked, answered or not', () => {
    const passed = quickPassed([], ['agent'])
    expect(setupMode(passed)).toBe('quick')
    expect(setupSteps({ ...facts, passed })).toEqual(['start', 'agent'])
    expect(stepAnswered('git', { ...facts, passed })).toBe(true)
    expect(stepAnswered('stats', { ...facts, passed })).toBe(true)
  })

  it('shows every step on Advanced, picked on Start or kept', () => {
    expect(setupSteps(facts, 'advanced')).toEqual(['start', 'git', 'agent', 'tracker', 'updates', 'stats'])
    expect(setupSteps({ ...facts, passed: advancedPassed(quickPassed([], [])) })).toEqual(['start', 'git', 'agent', 'tracker', 'updates', 'stats'])
  })

  it('drops Advanced and the steps Quick closed before when Quick is picked again', () => {
    expect(quickPassed(['advanced', 'git', 'agent', 'tracker'], ['git'])).toEqual(['tracker', 'quick', 'updates', 'stats', 'agent'])
    expect(advancedPassed(['quick', 'git', 'stats'])).toEqual(['git', 'stats', 'advanced'])
  })
})
