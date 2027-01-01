import { describe, expect, it } from 'vitest'
import type { AccountEntry } from '../../../src/account/model.js'
import { notice } from '../../../src/notice/notice.js'
import type { MachineAccount, MachineSignIn } from '../../../src/state.js'
import { signPlan, type SignState } from './plan.js'
import { ownsLogin, signInOf, withoutSignIn, withSignIn, type SignTarget } from './target.js'

const EMAIL = 'john.doe@example.com'
const status = (extra: object = {}) => ({ loggedIn: true, authMethod: 'oauth', email: EMAIL, orgName: null, subscriptionType: 'max', ...extra })
const entry = (extra: Partial<AccountEntry> = {}) =>
  ({ key: 'john', agent: 'claude', name: null, global: false, status: status(), needsLogin: false, apiKey: false, usage: {}, ...extra }) as AccountEntry
const folder = (extra: Partial<MachineAccount> = {}): MachineAccount => ({ key: 'john', agent: 'claude', email: EMAIL, signedIn: false, ...extra })
const machine = (extra: Partial<MachineSignIn> = {}): MachineSignIn => ({ machine: 'm-1', name: 'Example box', online: true, accounts: [], login: null, missing: [], ...extra })
const state = (accounts: AccountEntry[], ...machines: MachineSignIn[]): SignState => ({ account: { accounts }, machineSignIns: machines, ownMachine: 'own' })

/** The steps the window walks for `target`, named; a pick of the place or the agent is followed with the answer given. */
const step = (of: SignState, target: SignTarget) => signPlan(of, target)?.step.do ?? null

describe('the address of the sign-in window', () => {
  it('keeps what the button knows and leaves the page\'s own search', () => {
    const target: SignTarget = { on: 'm-1', agent: 'claude', folder: 'john', account: EMAIL, way: 'subscription', sign: 'token' }
    const search = withSignIn('?machine=m-1', target)
    expect(signInOf(new URLSearchParams(search))).toEqual(target)
    expect(withoutSignIn(search)).toBe('?machine=m-1')
  })

  it('is open with nothing known at all, and closed without its parameters', () => {
    expect(signInOf(new URLSearchParams(withSignIn('', {})))).toEqual({})
    expect(signInOf(new URLSearchParams('machine=m-1'))).toBeNull()
  })

  it('leaves `signIn` to the screen that signs in to Even Keel itself', () => {
    expect(new URLSearchParams(withSignIn('', { agent: 'claude' })).has('signIn')).toBe(false)
  })
})

describe('what the window asks of "Add account" (the task\'s table)', () => {
  const box = () => state([entry()], machine())

  it('asks the machine, the agent and the way from the hub\'s "+ Add account"', () => {
    expect(step(box(), {})).toBe('where')
    expect(step(box(), { on: 'hub' })).toBe('agent')
    expect(step(box(), { on: 'hub', agent: 'claude' })).toBe('add')
  })

  it('asks the machine and the way from "+ Add" of an agent on the hub', () => {
    expect(step(box(), { agent: 'codex' })).toBe('where')
    expect(step(box(), { agent: 'codex', on: 'm-1' })).toBe('add')
  })

  it('asks the agent and the way from a machine\'s page or panel', () => {
    expect(step(box(), { on: 'm-1' })).toBe('agent')
  })

  it('asks only the way from "+ Add" of an agent on a machine', () => {
    expect(step(box(), { on: 'm-1', agent: 'claude' })).toBe('add')
  })

  it('never asks the machine while the hub has none', () => {
    expect(step(state([]), {})).toBe('agent')
    expect(step(state([]), { agent: 'claude' })).toBe('add')
  })

  it('still asks the machine while every one is off the link', () => {
    expect(step(state([], machine({ online: false })), {})).toBe('where')
  })

  it('still asks the machine after a hub restart that no machine has answered yet (BTN-2699)', () => {
    const silent = { ...state([]), liveMachines: ['own', 'm-1'], machineNames: { own: 'Hub', 'm-1': 'Example box' } }
    expect(step(silent, {})).toBe('where')
    expect(step({ ...silent, liveMachines: ['own'] }, {})).toBe('agent')
  })

  it('asks the way of the first setup, which is always the hub\'s', () => {
    expect(step(box(), { on: 'hub', agent: 'claude' })).toBe('add')
  })

  it('starts with the install where the machine has no CLI of the agent', () => {
    expect(step(state([], machine({ missing: ['codex'] })), { on: 'm-1', agent: 'codex' })).toBe('install')
    expect(step(state([entry()], machine({ missing: ['claude'] })), { on: 'm-1', agent: 'claude', account: EMAIL })).toBe('install')
  })

  it('signs a new folder in at once when the button says to sign in fully', () => {
    expect(signPlan(state([]), { agent: 'claude', sign: 'full' })?.step).toEqual({ do: 'sign' })
  })

  it('shows nothing for a machine gone', () => {
    expect(signPlan(state([]), { on: 'm-9' })).toBeNull()
  })

  it('takes an agent unknown to the page as not told', () => {
    expect(step(state([]), { agent: 'gemini' })).toBe('agent')
  })
})

describe('a sign-in again on the hub', () => {
  const at = (extra: Partial<SignTarget> = {}): SignTarget => ({ agent: 'claude', account: EMAIL, folder: 'john', ...extra })
  const hub = (extra: Partial<AccountEntry> = {}) => state([entry(extra)], machine())

  it('asks a Claude subscription only the way: the full sign-in or a long token', () => {
    expect(signPlan(hub({ needsLogin: true }), at())).toEqual({ agent: 'claude', step: { do: 'claude', preset: 'full', folder: 'john', hubKey: 'john' } })
  })

  it('ties the offered token to a full sign-in only where one stays beside it', () => {
    const tied = (extra: Partial<AccountEntry>) => (signPlan(hub(extra), at())?.step as { tied?: boolean }).tied ?? false
    // A token goes into the folder itself, over its sign-in; the shared folder keeps it and the token goes elsewhere.
    expect(tied({})).toBe(false)
    expect(tied({ global: true })).toBe(true)
    expect(tied({ global: true, needsLogin: true })).toBe(false)
    expect(tied({ longToken: {} as never, keyReplaceable: true })).toBe(false)
    expect(tied({ longToken: { sameAs: 'work' } as never, keyReplaceable: true })).toBe(true)
  })

  it('does not ask again the way the button gave', () => {
    expect(signPlan(hub(), at({ sign: 'full' }))?.step).toEqual({ do: 'sign', folder: 'john' })
    expect(signPlan(hub(), at({ sign: 'token' }))?.step).toEqual({ do: 'token', folder: 'john', hubKey: 'john' })
  })

  it('starts a folder on a long token at the token, the full sign-in there to pick', () => {
    const token = { longToken: {} as never, keyReplaceable: true }
    expect(signPlan(hub(token), at())?.step).toMatchObject({ do: 'claude', preset: 'token' })
    expect(signPlan(hub(token), at({ sign: 'token' }))?.step).toEqual({ do: 'token', folder: 'john', replace: true })
  })

  it('asks a folder on a key for the new key', () => {
    expect(signPlan(hub({ apiKey: true, keyReplaceable: true }), at())?.step).toEqual({ do: 'key', folder: 'john', replace: true })
  })

  it('goes straight to the steps of an agent with one way', () => {
    expect(signPlan(hub({ agent: 'codex' }), at({ agent: 'codex' }))?.step).toEqual({ do: 'sign', folder: 'john' })
    const zen = { agent: 'opencode', signInMethod: 'copilot', status: status({ subscriptionType: 'github-copilot' }) }
    expect(signPlan(hub(zen), at({ agent: 'opencode' }))?.step).toEqual({ do: 'sign', folder: 'john', method: 'copilot' })
  })

  it('asks the way of an OpenCode folder that does not tell it', () => {
    expect(step(hub({ agent: 'opencode', status: status({ subscriptionType: null }) }), at({ agent: 'opencode' }))).toBe('choose')
  })

  it('shows the terminal\'s sign-in of a folder that has one', () => {
    expect(signPlan(hub({ terminalLogin: 'copilot login' }), at())?.step).toEqual({ do: 'terminal', command: 'copilot login' })
  })

  it('has no step for a folder gone, a cloud or a key kept outside Even Keel', () => {
    expect(signPlan(state([]), at())).toBeNull()
    expect(signPlan(hub({ cloud: { cloud: 'bedrock' } as never }), at())).toBeNull()
    expect(signPlan(hub({ apiKey: true }), at())).toBeNull()
  })

  it('is the hub\'s for the own machine\'s id too', () => {
    expect(step(hub(), at({ on: 'own' }))).toBe('claude')
  })
})

describe('a sign-in again on a machine', () => {
  const at = (extra: Partial<SignTarget> = {}): SignTarget => ({ on: 'm-1', agent: 'claude', account: EMAIL, ...extra })
  const there = (accounts: AccountEntry[], extra: Partial<MachineSignIn> = {}) => state(accounts, machine(extra))

  it('asks a Claude folder the way, the hub\'s account of it given to a long token', () => {
    expect(signPlan(there([entry({ key: 'work' })], { accounts: [folder({ hubKeys: ['work'] })] }), at({ folder: 'john' }))?.step)
      .toEqual({ do: 'claude', preset: 'full', folder: 'john', hubKey: 'work' })
  })

  it('signs any other subscription in the way its folder signed in by', () => {
    expect(signPlan(there([], { accounts: [folder({ agent: 'opencode', signInMethod: 'copilot' })] }), at({ agent: 'opencode', folder: 'john' }))?.step)
      .toEqual({ do: 'sign', folder: 'john', method: 'copilot' })
    expect(signPlan(there([], { accounts: [folder({ agent: 'codex' })] }), at({ agent: 'codex', folder: 'john' }))?.step).toEqual({ do: 'sign', folder: 'john' })
  })

  it('asks the way of a folder that does not tell it, of those that work there', () => {
    const plan = signPlan(there([], { accounts: [folder({ agent: 'opencode' })] }), at({ agent: 'opencode', folder: 'john' }))
    expect(plan?.step.do === 'choose' && plan.step.ways.map((way) => way.id)).toEqual(['chatgpt', 'copilot', 'go', 'apiKey'])
    expect(step(there([], { accounts: [folder({ agent: 'codex', email: null })] }), at({ agent: 'codex', folder: 'john' }))).toBe('choose')
  })

  it('signs a folder whose ChatGPT sign-in was revoked in by ChatGPT, whatever it told and known by nothing else (BTN-2609)', () => {
    const usage = { state: 'stale', reason: notice('usage.chatGptRevoked', {}), since: null } as const
    const revoked = (extra: Partial<MachineAccount>) => there([], { accounts: [folder({ signedIn: true, email: null, usage, ...extra })] })
    expect(signPlan(revoked({ agent: 'opencode' }), at({ agent: 'opencode', folder: 'john' }))?.step).toEqual({ do: 'sign', folder: 'john', method: 'chatgpt' })
    expect(signPlan(revoked({ agent: 'codex' }), at({ agent: 'codex', folder: 'john' }))?.step).toEqual({ do: 'sign', folder: 'john' })
  })

  it('takes a key for a folder that runs on one', () => {
    expect(signPlan(there([], { accounts: [folder({ paysPerToken: true })] }), at({ folder: 'john' }))?.step).toEqual({ do: 'key', folder: 'john' })
  })

  it('replaces the key of a folder that can, OpenCode Go\'s that pays for a subscription too (BTN-2626)', () => {
    const go = folder({ agent: 'opencode', signedIn: true, email: null, keyReplaceable: true })
    expect(signPlan(there([], { accounts: [go] }), at({ agent: 'opencode', folder: 'john' }))?.step).toEqual({ do: 'key', folder: 'john', replace: true })
  })

  it('starts a long token\'s folder at the token, and replaces it there for a button that said so', () => {
    const own = { accounts: [folder({ longToken: true })] }
    expect(signPlan(there([entry()], own), at({ folder: 'john' }))?.step).toMatchObject({ do: 'claude', preset: 'token', folder: 'john' })
    expect(signPlan(there([entry()], own), at({ folder: 'john', sign: 'token' }))?.step).toEqual({ do: 'token', folder: 'john', replace: true })
  })

  it('makes a new folder for an account the machine has none of, the way the hub\'s folder signed in by', () => {
    const openai = entry({ agent: 'opencode', signInMethod: 'chatgpt', status: status({ subscriptionType: 'openai' }) })
    expect(signPlan(there([openai]), at({ agent: 'opencode' }))?.step).toEqual({ do: 'sign', method: 'chatgpt' })
    expect(signPlan(there([entry()]), at())?.step).toEqual({ do: 'claude', preset: 'full', hubKey: 'john' })
    expect(signPlan(there([entry()]), at({ sign: 'token' }))?.step).toEqual({ do: 'token', hubKey: 'john' })
    expect(step(there([entry({ agent: 'codex' })]), at({ agent: 'codex' }))).toBe('sign')
  })

  it('takes a key for an account the hub runs on a key, and asks the way of one the hub does not know', () => {
    expect(step(there([entry({ agent: 'codex', apiKey: true })]), at({ agent: 'codex' }))).toBe('key')
    expect(step(there([]), at({ agent: 'codex' }))).toBe('choose')
  })

  it('uses the machine\'s own CLI folder signed in as the account but not added (BTN-1568)', () => {
    expect(step(there([entry()], { globals: [{ key: 'global', agent: 'claude', email: EMAIL }] }), at())).toBe('global')
  })

  it('has no step for a cloud', () => {
    expect(signPlan(there([entry({ cloud: { cloud: 'bedrock' } as never })]), at())).toBeNull()
  })
})

describe('ownsLogin', () => {
  it('is the sign-in of the window\'s agent in its folder or a new one, at its place', () => {
    const target: SignTarget = { on: 'm-1', agent: 'claude', folder: 'john' }
    expect(ownsLogin(target, { agent: 'claude', target: 'john' }, 'm-1')).toBe(true)
    expect(ownsLogin(target, { agent: 'claude', target: null }, 'm-1')).toBe(true)
    expect(ownsLogin(target, { agent: 'claude', target: 'jane' }, 'm-1')).toBe(false)
    expect(ownsLogin(target, { agent: 'codex', target: 'john' }, 'm-1')).toBe(false)
    expect(ownsLogin(target, { agent: 'claude', target: 'john' }, 'm-2')).toBe(false)
    expect(ownsLogin(target, { agent: 'claude', target: 'john' })).toBe(false)
    expect(ownsLogin({ agent: 'claude', folder: 'john' }, { agent: 'claude', target: 'john' })).toBe(true)
    expect(ownsLogin({ on: 'hub', agent: 'claude' }, { agent: 'claude', target: null })).toBe(true)
  })
})
