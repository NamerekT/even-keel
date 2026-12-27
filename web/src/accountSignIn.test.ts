import { describe, expect, it } from 'vitest'
import type { AccountEntry } from '../../src/account/model.js'
import type { MachineAccount, MachineSignIn } from '../../src/state.js'
import { ownsLogin, signInOf, signPlan, withoutSignIn, withSignIn, type SignState, type SignTarget } from './accountSignIn.js'

const EMAIL = 'john.doe@example.com'
const status = (extra: object = {}) => ({ loggedIn: true, authMethod: 'oauth', email: EMAIL, orgName: null, subscriptionType: 'max', ...extra })
const entry = (extra: Partial<AccountEntry> = {}) =>
  ({ key: 'john', agent: 'claude', name: null, global: false, status: status(), needsLogin: false, apiKey: false, usage: {}, ...extra }) as AccountEntry
const folder = (extra: Partial<MachineAccount> = {}): MachineAccount => ({ key: 'john', agent: 'claude', email: EMAIL, signedIn: false, ...extra })
const machine = (extra: Partial<MachineSignIn> = {}): MachineSignIn => ({ machine: 'm-1', name: 'Example box', online: true, accounts: [], login: null, missing: [], ...extra })
const state = (accounts: AccountEntry[], ...machines: MachineSignIn[]): SignState => ({ account: { accounts }, machineSignIns: machines, ownMachine: 'own' })

const at = (extra: Partial<SignTarget> = {}): SignTarget => ({ agent: 'claude', account: EMAIL, machine: 'm-1', ...extra })

describe('the address of an account\'s sign-in', () => {
  it('keeps the account, its folder and machine, and leaves the page\'s own search', () => {
    const target = at({ folder: 'john' })
    const search = withSignIn('?machine=m-1', target)
    expect(signInOf(new URLSearchParams(search))).toEqual(target)
    expect(withoutSignIn(search)).toBe('?machine=m-1')
    expect(signInOf(new URLSearchParams(''))).toBeNull()
  })

  it('leaves `signIn` to the screen that signs in to Even Keel itself', () => {
    expect(new URLSearchParams(withSignIn('', at({ folder: 'john' }))).has('signIn')).toBe(false)
  })

  it('has no folder or machine for a new folder of the hub', () => {
    const target = { agent: 'codex', account: EMAIL }
    expect(signInOf(new URLSearchParams(withSignIn('', target)))).toEqual(target)
  })
})

describe('signPlan on a machine elsewhere', () => {
  it('asks a Claude subscription how to sign in, the hub\'s account of it given to a long token', () => {
    const there = machine({ accounts: [folder({ hubKeys: ['work'] })] })
    expect(signPlan(state([entry({ key: 'work' })], there), at({ folder: 'john' }))).toEqual({ on: 'machine', machine: there, folder: 'john', step: { do: 'claude', hubKey: 'work' } })
  })

  it('signs any other subscription in the way its folder signed in by', () => {
    const there = machine({ accounts: [folder({ agent: 'opencode', signInMethod: 'copilot' })] })
    expect(signPlan(state([], there), at({ agent: 'opencode', folder: 'john' }))).toMatchObject({ folder: 'john', step: { do: 'sign', method: 'copilot' } })
    const codex = machine({ accounts: [folder({ agent: 'codex' })] })
    expect(signPlan(state([], codex), at({ agent: 'codex', folder: 'john' }))).toMatchObject({ step: { do: 'sign' } })
  })

  it('asks the way of an OpenCode folder that does not tell it, of those that work there', () => {
    const there = machine({ accounts: [folder({ agent: 'opencode' })] })
    const plan = signPlan(state([], there), at({ agent: 'opencode', folder: 'john' }))
    expect(plan).toMatchObject({ folder: 'john', step: { do: 'choose' } })
    expect(plan?.on === 'machine' && plan.step.do === 'choose' && plan.step.ways.map((way) => way.id)).toEqual(['chatgpt', 'copilot', 'go', 'apiKey'])
  })

  it('asks the way of a folder known by no e-mail', () => {
    const there = machine({ accounts: [folder({ agent: 'codex', email: null })] })
    expect(signPlan(state([], there), at({ agent: 'codex', folder: 'john' }))).toMatchObject({ step: { do: 'choose' } })
  })

  it('takes a key for a folder that runs on one', () => {
    const there = machine({ accounts: [folder({ paysPerToken: true })] })
    expect(signPlan(state([], there), at({ folder: 'john' }))).toMatchObject({ folder: 'john', step: { do: 'key' } })
  })

  it('puts no browser sign-in into a long token\'s folder: a new token in the place of its own', () => {
    const there = machine({ accounts: [folder({ longToken: true })] })
    expect(signPlan(state([entry()], there), at({ folder: 'john' }))).toMatchObject({ on: 'machine', step: { do: 'replace', folder: 'john' } })
  })

  it('makes a new folder for an account the machine has none of, the way the hub\'s folder signed in by', () => {
    const openai = entry({ agent: 'opencode', signInMethod: 'chatgpt', status: status({ subscriptionType: 'openai' }) })
    const plan = signPlan(state([openai], machine()), at({ agent: 'opencode' }))
    expect(plan).toMatchObject({ step: { do: 'sign', method: 'chatgpt' } })
    expect(plan).not.toHaveProperty('folder')
    expect(signPlan(state([entry()], machine()), at())).toMatchObject({ step: { do: 'claude', hubKey: 'john' } })
    expect(signPlan(state([entry({ agent: 'codex' })], machine()), at({ agent: 'codex' }))).toMatchObject({ step: { do: 'sign' } })
  })

  it('takes a key for an absent account the hub runs on a key, and asks the way of one the hub does not know', () => {
    expect(signPlan(state([entry({ agent: 'codex', apiKey: true })], machine()), at({ agent: 'codex' }))).toMatchObject({ step: { do: 'key' } })
    expect(signPlan(state([], machine()), at({ agent: 'codex' }))).toMatchObject({ step: { do: 'choose' } })
  })

  it('uses the machine\'s own CLI folder signed in as the account but not added (BTN-1568)', () => {
    const there = machine({ globals: [{ key: 'global', agent: 'claude', email: EMAIL }] })
    expect(signPlan(state([entry()], there), at())).toMatchObject({ step: { do: 'global' } })
  })

  it('leaves to "Add account" what this window can not do', () => {
    expect(signPlan(state([]), at())).toBeNull()
    expect(signPlan(state([entry({ cloud: { cloud: 'bedrock' } as never })], machine()), at())).toBeNull()
  })
})

describe('signPlan on the hub', () => {
  const hub = (extra: Partial<SignTarget> = {}): SignTarget => ({ agent: 'claude', account: EMAIL, folder: 'john', ...extra })

  it('signs the folder in again at once', () => {
    expect(signPlan(state([entry({ needsLogin: true })]), hub())).toEqual({ on: 'hub', step: { do: 'sign', folder: 'john' } })
    const zen = entry({ agent: 'opencode', signInMethod: 'copilot', status: status({ subscriptionType: 'github-copilot' }) })
    expect(signPlan(state([zen]), hub({ agent: 'opencode' }))).toMatchObject({ step: { do: 'sign', method: 'copilot' } })
  })

  it('asks the way of an OpenCode folder that does not tell it', () => {
    expect(signPlan(state([entry({ agent: 'opencode', status: status({ subscriptionType: null }) })]), hub({ agent: 'opencode' }))).toMatchObject({ step: { do: 'choose' } })
  })

  it('shows the terminal\'s sign-in of a folder that has one, and replaces the key or token of one that runs on it', () => {
    expect(signPlan(state([entry({ terminalLogin: 'copilot login' })]), hub())).toMatchObject({ step: { do: 'terminal', command: 'copilot login' } })
    expect(signPlan(state([entry({ longToken: {} as never, keyReplaceable: true })]), hub())).toMatchObject({ step: { do: 'replace' } })
    expect(signPlan(state([entry({ apiKey: true })]), hub())).toBeNull()
  })

  it('is the hub\'s for the own machine\'s id too, and nothing for a folder gone', () => {
    expect(signPlan(state([entry()]), hub({ machine: 'own' }))).toMatchObject({ on: 'hub' })
    expect(signPlan(state([]), hub())).toBeNull()
    expect(signPlan(state([entry()]), { agent: 'claude', account: EMAIL, machine: 'own' })).toBeNull()
  })
})

describe('ownsLogin', () => {
  it('is the sign-in of the target\'s agent in its folder or a new one, on its machine', () => {
    const target = at({ folder: 'john' })
    expect(ownsLogin(target, { agent: 'claude', target: 'john' }, 'm-1')).toBe(true)
    expect(ownsLogin(target, { agent: 'claude', target: null }, 'm-1')).toBe(true)
    expect(ownsLogin(target, { agent: 'claude', target: 'jane' }, 'm-1')).toBe(false)
    expect(ownsLogin(target, { agent: 'codex', target: 'john' }, 'm-1')).toBe(false)
    expect(ownsLogin(target, { agent: 'claude', target: 'john' }, 'm-2')).toBe(false)
    expect(ownsLogin(target, { agent: 'claude', target: 'john' })).toBe(false)
    expect(ownsLogin({ agent: 'claude', account: EMAIL, folder: 'john' }, { agent: 'claude', target: 'john' })).toBe(true)
    expect(ownsLogin(null, { agent: 'claude', target: 'john' })).toBe(false)
  })
})
