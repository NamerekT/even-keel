import { describe, expect, it } from 'vitest'
import type { AccountEntry, AccountView } from '../../../src/account/model.js'
import type { EvenKeelState, MachineAccount, MachineSignIn } from '../../../src/state.js'
import { accountName } from '../accountName.js'
import { launchAccounts, projectMachinesOf } from './launchAccounts.js'

const entry = (key: string, patch: Partial<AccountEntry> = {}): AccountEntry => ({
  key, name: null, agent: 'claude', global: false, error: null, loginExpiresAt: null, needsLogin: false, sessions: [], projects: [],
  removing: false, configPending: false, apiKey: false, limits: null, usage: { state: 'ok', reason: null, since: null },
  status: { loggedIn: true, authMethod: 'claude.ai', email: `${key}@example.com`, orgName: null, subscriptionType: 'max' }, ...patch,
})

const hub = (accounts: AccountEntry[]): AccountView => ({ active: 'john', accounts, pool: [], apps: [], login: null, loginBlock: null, missing: [] })

const folder = (key: string, patch: Partial<MachineAccount> = {}): MachineAccount => ({
  key, agent: 'claude', email: `${key}@example.com`, signedIn: true, ...patch,
})

const machine = (id: string, name: string, accounts: MachineAccount[]): MachineSignIn => ({ machine: id, name, online: true, accounts, login: null, missing: [] })

const added = (view: AccountView) => view.accounts.slice(1).map((each) => [each.key, each.agent, accountName(each, view.accounts)])

describe('launchAccounts', () => {
  it("adds the folders only the level's machines have, each under its folder's name", () => {
    const signIns = [
      machine('m1', 'Example desktop', [folder('solo'), folder('codex-ci', { agent: 'codex', email: null, name: 'Build key' })]),
      machine('m2', 'Example laptop', [folder('elsewhere')]),
    ]
    const { view, only } = launchAccounts({ account: hub([entry('john')]), machineSignIns: signIns }, ['m1'])
    expect(view.accounts[0]!.key).toBe('john')
    expect(added(view)).toEqual([['solo', 'claude', 'solo@example.com'], ['codex-ci', 'codex', 'Build key']])
    expect([...only]).toEqual([['claude:solo', ['Example desktop']], ['codex:codex-ci', ['Example desktop']]])
  })

  it("leaves out a name the hub's folder has, a folder standing for a hub account and a replaced one", () => {
    const signIns = [machine('m1', 'Example desktop', [
      // The name means the hub's folder, whatever account and agent the machine's one is of.
      folder('john', { agent: 'codex', email: 'other@example.com' }),
      folder('token', { email: 'john@example.com', longToken: true, hubKeys: ['john'] }),
      folder('old-build', { email: 'John@example.com' }),
      folder('shared', { signedIn: false, worksIn: 'solo' }),
    ])]
    const { view } = launchAccounts({ account: hub([entry('john')]), machineSignIns: signIns }, ['m1'])
    expect(added(view)).toEqual([])
  })

  it('offers one folder name of several machines once, by the name alone where their accounts differ', () => {
    const signIns = [
      machine('m1', 'Example desktop', [folder('same'), folder('mixed', { email: 'jane@example.com' })]),
      machine('m2', 'Example laptop', [folder('same'), folder('mixed', { email: 'mary@example.com' })]),
    ]
    const { view, only } = launchAccounts({ account: hub([entry('john')]), machineSignIns: signIns }, ['m1', 'm2'])
    expect(added(view)).toEqual([['same', 'claude', 'same@example.com'], ['mixed', 'claude', 'mixed']])
    expect(only.get('claude:same')).toEqual(['Example desktop', 'Example laptop'])
    expect(only.get('claude:mixed')).toEqual(['Example desktop', 'Example laptop'])
  })

  it('says of a folder signed out on every machine that it is, and of one signed in somewhere that it is not', () => {
    const signIns = [
      machine('m1', 'Example desktop', [folder('out', { signedIn: false }), folder('half', { signedIn: false })]),
      machine('m2', 'Example laptop', [folder('half')]),
    ]
    const { view } = launchAccounts({ account: hub([entry('john')]), machineSignIns: signIns }, ['m1', 'm2'])
    expect(view.accounts.slice(1).map((each) => [each.key, each.status?.loggedIn])).toEqual([['out', false], ['half', true]])
  })

  it('is the hub view itself with no such folder', () => {
    const account = hub([entry('john')])
    expect(launchAccounts({ account, machineSignIns: [] }, ['m1']).view).toBe(account)
  })
})

describe('projectMachinesOf', () => {
  it("takes every machine of the project's list, else the pool's, else none", () => {
    const state = { pools: { ABC: ['pc', 'm1'] }, projectMachines: { ABC: ['pc', 'm1', 'm2'] } } as Pick<EvenKeelState, 'pools' | 'projectMachines'>
    expect(projectMachinesOf(state, 'ABC')).toEqual(['pc', 'm1', 'm2'])
    expect(projectMachinesOf({ pools: state.pools }, 'ABC')).toEqual(['pc', 'm1'])
    expect(projectMachinesOf({}, 'ABC')).toEqual([])
  })
})
