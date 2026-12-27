import { describe, expect, it } from 'vitest'
import type { AccountEntry, AccountView } from '../../src/account/model.js'
import type { RateLimits } from '../../src/limits/model.js'
import type { EvenKeelState, MachineCard, MachineCardAccount } from '../../src/state.js'
import { folderLimits, sameAccountOn, withLimits } from './machineLimits.js'

const NOW = new Date('2026-12-20T12:00:00.000Z')
const AHEAD = '2026-12-20T15:00:00.000Z'
const PAST = '2026-12-20T09:00:00.000Z'

const limits = (used: number, updatedAt = '2026-12-20T11:00:00.000Z', resetsAt = AHEAD): RateLimits =>
  ({ fiveHour: { usedPercentage: used, resetsAt }, sevenDay: null, updatedAt, source: 'usage' }) as RateLimits

const entry = (key: string, patch: Partial<AccountEntry> = {}): AccountEntry => ({
  key, name: null, agent: 'claude', global: false, error: null, loginExpiresAt: null, needsLogin: false, sessions: [], projects: [],
  removing: false, configPending: false, apiKey: false, limits: null, usage: { state: 'ok', reason: null, since: null },
  status: { loggedIn: true, authMethod: 'claude.ai', email: `${key}@example.com`, orgName: null, subscriptionType: 'max' }, ...patch,
})

const hub = (accounts: AccountEntry[]): AccountView => ({ active: accounts[0]?.key ?? '', accounts, login: null, loginBlock: null, apps: [], pool: [], missing: [] })

const folder = (key: string, patch: Partial<MachineCardAccount> = {}): MachineCardAccount => ({ key, agent: 'claude', email: null, signedIn: true, name: null, limits: null, ...patch })

const card = (id: string, accounts: MachineCardAccount[], own = false) => ({ id, own, accounts }) as unknown as MachineCard

describe("a machine folder's limits (BTN-2584)", () => {
  const view = hub([entry('john', { limits: limits(20) }), entry('jane', { limits: limits(90) })])

  it('takes the ones the machine read, past a reset without the window', () => {
    expect(folderLimits(view, [], 'desk', folder('token', { linked: 'john', limits: limits(55) }), NOW)?.fiveHour?.usedPercentage).toBe(55)
    expect(folderLimits(view, [], 'desk', folder('token', { linked: 'john', limits: limits(55, undefined, PAST) }), NOW)?.fiveHour).toBeNull()
  })

  it('takes those of the same hub account on the hub or another machine when the machine sent none, never of a folder of the same name', () => {
    const elsewhere = card('nas', [folder('full', { hubKeys: ['john'], limits: limits(70, '2026-12-20T11:30:00.000Z') })])
    expect(folderLimits(view, [elsewhere], 'desk', folder('jane', { linked: 'john' }), NOW)?.fiveHour?.usedPercentage).toBe(70)
    expect(folderLimits(view, [], 'desk', folder('jane', { linked: 'john' }), NOW)?.fiveHour?.usedPercentage).toBe(20)
    expect(folderLimits(view, [], 'desk', folder('john'), NOW)).toBeNull()
  })

  it('takes those of the full sign-in a hub long token was said to be of', () => {
    const accounts = hub([entry('token', { longToken: { until: null, sameAs: 'john' } }), entry('john', { limits: limits(20) })])
    expect(folderLimits(accounts, [], 'desk', folder('other', { hubKeys: ['token'] }), NOW)?.fiveHour?.usedPercentage).toBe(20)
  })

  it('takes none for a signed-out folder, a key or another agent', () => {
    expect(folderLimits(view, [], 'desk', folder('token', { linked: 'john', signedIn: false }), NOW)).toBeNull()
    expect(folderLimits(view, [], 'desk', folder('token', { linked: 'john', paysPerToken: true }), NOW)).toBeNull()
    expect(folderLimits(hub([entry('codex', { agent: 'codex', limits: limits(20) })]), [], 'desk', folder('codex', { agent: 'codex', hubKeys: ['codex'] }), NOW)).toBeNull()
  })
})

describe("a chat's machine accounts (BTN-2584)", () => {
  const accounts = hub([entry('john', { limits: limits(100) }), entry('jane')])
  const state = (folders: MachineCardAccount[]) => ({
    account: accounts, ownMachine: 'hub',
    machineSignIns: [{ machine: 'desk', name: 'Example desktop', online: true, login: null, missing: [], accounts: folders }],
  }) as unknown as EvenKeelState
  const panel = (key: string) => entry(key, { status: { loggedIn: true, authMethod: 'oauth_token', email: null, orgName: null, subscriptionType: null }, longToken: { until: null } })

  it('fills in the limits a folder there has none of, and leaves the hub own machine as it is', () => {
    const [filled] = withLimits(state([folder('token', { linked: 'john', longToken: true })]), [], 'desk', [panel('token')], NOW)
    expect(filled!.limits?.fiveHour?.usedPercentage).toBe(100)
    const own = [panel('token')]
    expect(withLimits(state([]), [], 'hub', own, NOW)).toBe(own)
    expect(withLimits(state([]), [], undefined, own, NOW)).toBe(own)
  })

  it('sees one account in two folders of one hub account, whatever their names', () => {
    const same = sameAccountOn(state([folder('global', { hubKeys: ['john'] }), folder('token', { linked: 'john' }), folder('spare', { hubKeys: ['jane'] })]), 'desk')
    expect(same(panel('global'), panel('token'))).toBe(true)
    expect(same(panel('global'), panel('spare'))).toBe(false)
    // Matched to nothing of the hub's, two folders are two accounts.
    expect(sameAccountOn(state([]), 'desk')(panel('one'), panel('two'))).toBe(false)
  })

  it("on the hub's own machine a long token and its full sign-in are one account", () => {
    const same = sameAccountOn({ ...state([]), account: hub([entry('token', { longToken: { until: null, sameAs: 'john' } }), entry('john')]) }, undefined)
    expect(same(entry('token', { longToken: { until: null, sameAs: 'john' } }), entry('john'))).toBe(true)
    expect(same(entry('john'), entry('jane'))).toBe(false)
  })
})
