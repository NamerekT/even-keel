import { describe, expect, it } from 'vitest'
import { removeProblem, type AccountEntry, type AccountView } from '../../src/account/model.js'
import { notice } from '../../src/notice/notice.js'
import type { RateLimits } from '../../src/limits/model.js'
import type { EvenKeelState, MachineCard, MachineCardAccount, MachineSignIn } from '../../src/state.js'
import { accessOf } from './accounts.js'
import { headerAccount, launchLevelsOn, machineAccountView, machineLevels, machineUses, placeAccount } from './machineAccountView.js'

const limits = (used: number) => ({ fiveHour: { usedPercentage: used, resetsAt: '2099-01-01T00:00:00.000Z' }, sevenDay: null, updatedAt: '', source: 'usage' }) as unknown as RateLimits

const account = (key: string, patch: Partial<MachineCardAccount> = {}): MachineCardAccount => ({
  key, agent: 'claude', email: `${key}@example.com`, signedIn: true, name: null, limits: null, ...patch,
})

const card = (patch: Partial<MachineCard> = {}): MachineCard => ({
  id: 'm1', name: 'Example desktop', color: '#7a8fa6', own: false, online: true, offlineSince: null, gitUser: true, agents: ['claude'],
  limitedUntil: {}, projects: [], accounts: [], active: null, ...patch,
})

const entry = (key: string, patch: Partial<AccountEntry> = {}): AccountEntry => ({
  key, name: null, agent: 'claude', global: false, error: null, loginExpiresAt: null, needsLogin: false, sessions: ['s1'], projects: ['ABC'],
  removing: false, configPending: false, apiKey: false, limits: limits(5), usage: { state: 'ok', reason: null, since: null },
  status: { loggedIn: true, authMethod: 'claude.ai', email: `${key}@example.com`, orgName: null, subscriptionType: 'max' }, ...patch,
})

const hub = (accounts: AccountEntry[], active = 'john'): AccountView => ({ active, accounts, pool: [], apps: [], login: null, loginBlock: null, missing: [] })

const signIn = (accounts: MachineCardAccount[], patch: Partial<MachineSignIn> = {}): MachineSignIn => ({
  machine: 'm1', name: 'Example desktop', online: true, accounts, login: null, missing: [], ...patch,
})

describe('machineAccountView', () => {
  it("gives the machine's accounts with the limits it read and the hub's plan, then the hub's accounts not signed in there", () => {
    const accounts = [account('folder', { email: 'John@example.com', limits: limits(37), sessions: ['a', 'b'], transport: 'sdk' }), account('mary', { signedIn: false })]
    const view = machineAccountView(hub([entry('john'), entry('jane'), entry('mary')]), card({ accounts, active: 'folder' }), signIn(accounts))
    expect(view.view.accounts.map((each) => [each.key, each.status?.email, each.status?.subscriptionType, each.limits?.fiveHour?.usedPercentage ?? null, each.sessions.length, each.transport ?? null])).toEqual([
      ['claude:folder', 'John@example.com', 'max', 37, 2, 'sdk'],
      ['claude:mary', 'mary@example.com', 'max', null, 0, null],
      ['hub:jane', 'jane@example.com', 'max', null, 0, null],
    ])
    expect(view.view.active).toBe('claude:folder')
    expect([...view.away]).toEqual([
      ['claude:mary', { agent: 'claude', account: 'mary', why: 'out', way: 'subscription', noCli: false }],
      ['hub:jane', { agent: 'claude', why: 'hub', way: 'subscription', noCli: false }],
    ])
    expect([...view.here]).toEqual([['john', 'claude:folder'], ['mary', 'claude:mary'], ['jane', 'hub:jane']])
  })

  it("gives a key what is left of it from the hub's folder on the same key, the newest reading, never from another key's (BTN-2721)", () => {
    const keyLimit = (remaining: number, at: string) => ({ remaining, limit: 10, reset: 'monthly' as const, at })
    const key = (name: string, print: string, patch: Partial<MachineCardAccount> = {}) =>
      account(name, { agent: 'opencode', email: null, apiKey: true, heldKey: { kind: 'openrouter', tail: '1234', print }, ...patch })
    const held = (name: string, print: string, patch: Partial<AccountEntry>) => entry(name, { agent: 'opencode', apiKey: true, limits: null, heldKey: { kind: 'openrouter', tail: '1234', print }, ...patch })
    const accounts = [
      key('same', 'p1', { keyLimit: keyLimit(8, '2026-12-30T10:00:00.000Z') }),
      key('linked', 'p2', { linked: 'hub-p1' }),
      key('refused', 'p3'),
    ]
    const hubAccounts = [
      held('hub-p1', 'p1', { keyLimit: keyLimit(7, '2026-12-30T11:00:00.000Z'), balance: { usd: 12, at: '2026-12-30T11:00:00.000Z' } }),
      held('hub-p3', 'p3', { balance: { rejected: true, at: '2026-12-30T11:00:00.000Z' } }),
    ]
    const view = machineAccountView(hub(hubAccounts), card({ accounts }), signIn(accounts))
    expect(view.view.accounts.slice(0, 3).map((each) => [each.key, each.keyLimit?.remaining, each.balance])).toEqual([
      ['opencode:same', 7, { usd: 12, at: '2026-12-30T11:00:00.000Z' }],
      ['opencode:linked', undefined, undefined],
      ['opencode:refused', undefined, undefined],
    ])
  })

  it("says a folder's ChatGPT sign-in was revoked there, the folder still signed in (BTN-2609)", () => {
    const usage = { state: 'stale', reason: notice('usage.chatGptRevoked', {}), since: null } as const
    const accounts = [account('work', { agent: 'opencode', usage })]
    const view = machineAccountView(hub([]), card({ accounts }), signIn(accounts))
    expect(view.view.accounts[0]!.usage).toEqual(usage)
    expect(view.away.size).toBe(0)
  })

  it('keeps an account only the machine has, and names an agent whose CLI the machine lacks', () => {
    const accounts = [account('other', { agent: 'codex', email: null, name: 'Spare' })]
    const view = machineAccountView(hub([entry('john')]), card({ accounts }), signIn(accounts, { missing: ['claude'] }))
    expect(view.view.accounts.map((each) => [each.key, each.agent, each.name, each.status?.email ?? null])).toEqual([
      ['codex:other', 'codex', 'Spare', null],
      ['hub:john', 'claude', null, 'john@example.com'],
    ])
    expect(view.away.get('hub:john')).toEqual({ agent: 'claude', why: 'hub', way: 'subscription', noCli: true })
    expect(view.view.active).toBe('')
  })

  it("names an account the hub has by the hub's folder, one name everywhere; a key or one the hub lacks by the machine's (BTN-1584)", () => {
    const accounts = [
      account('folder', { email: 'John@example.com', name: 'Old name there' }),
      account('key', { email: null, name: 'Key there' }),
      account('solo', { name: 'Solo there' }),
    ]
    const view = machineAccountView(hub([entry('john', { name: 'Work' })]), card({ accounts }), signIn(accounts))
    expect(view.view.accounts.slice(0, 3).map((each) => [each.key, each.name])).toEqual([['claude:folder', 'Work'], ['claude:key', 'Key there'], ['claude:solo', 'Solo there']])
    expect([...view.hubFolders]).toEqual([['claude:folder', 'john']])
  })

  it("takes the hub's folder the machine's chain runs in a folder there, a key's too, ahead of the e-mail (EKR-159)", () => {
    const accounts = [
      account('work', { agent: 'copilot', email: null, name: 'Copilot there', apiKey: true, hubKeys: ['copilot'] }),
      account('folder', { email: 'john@example.com', hubKeys: ['jane'] }),
      account('other', { agent: 'copilot', email: null, apiKey: true }),
    ]
    const hubCopilot = entry('copilot', { agent: 'copilot', name: 'Copilot work', apiKey: true, status: { loggedIn: true, authMethod: 'api_key', email: null, orgName: null, subscriptionType: null } })
    const view = machineAccountView(hub([hubCopilot, entry('john'), entry('jane', { name: 'Jane' })]), card({ accounts }), signIn(accounts))
    expect(view.view.accounts.slice(0, 3).map((each) => [each.key, each.name])).toEqual([['copilot:work', 'Copilot work'], ['claude:folder', 'Jane'], ['copilot:other', null]])
    expect([...view.hubFolders]).toEqual([['copilot:work', 'copilot'], ['claude:folder', 'jane']])
    expect(view.here.get('copilot')).toBe('copilot:work')
    expect(machineLevels([{ account: 'copilot', source: 'project' }], view)).toEqual([{ account: 'copilot:work', source: 'project' }])
  })

  it("takes the hub's folder a folder there is linked to by hand ahead of what the machine told (EKR-170)", () => {
    const accounts = [account('free', { agent: 'opencode', email: null, linked: 'team', hubKeys: ['solo'] }), account('folder')]
    const opencode = (key: string, name: string) => entry(key, { agent: 'opencode', name, status: { loggedIn: true, authMethod: 'none', email: null, orgName: null, subscriptionType: null } })
    const view = machineAccountView(hub([opencode('team', 'Team'), opencode('solo', 'Solo'), entry('folder')]), card({ accounts }), signIn(accounts))
    expect(view.view.accounts.slice(0, 2).map((each) => [each.key, each.name])).toEqual([['opencode:free', 'Team'], ['claude:folder', null]])
    expect([...view.hubFolders]).toEqual([['opencode:free', 'team'], ['claude:folder', 'folder']])
    expect([...view.linked]).toEqual([['opencode:free', 'team']])
    expect(view.here.get('solo')).toBe('opencode:free')
  })

  it('marks a signed-out folder that is on a long token there itself, not one the hub alone holds a token for (BTN-2561)', () => {
    const accounts = [account('ci', { signedIn: false, longToken: true }), account('spare', { signedIn: false })]
    const view = machineAccountView(hub([entry('spare', { longToken: { until: null } })]), card({ accounts }), signIn(accounts))
    expect(view.away.get('claude:ci')).toMatchObject({ way: 'token', onToken: true })
    expect(view.away.get('claude:spare')).toMatchObject({ way: 'token' })
    expect(view.away.get('claude:spare')).not.toHaveProperty('onToken')
  })

  it("carries when a folder's sign-in ends there, a long token's last day and what can be replaced (BTN-2602)", () => {
    const accounts = [
      account('full', { loginExpiresAt: '2027-01-09T00:00:00.000Z' }),
      account('token', { longToken: true, tokenUntil: '2027-05-01T00:00:00.000Z' }),
      account('hand', { longToken: true }),
      account('global', { longToken: true }),
      account('key', { paysPerToken: true, keyReplaceable: true }),
      account('older', {}),
    ]
    const rows = machineAccountView(hub([entry('full', { loginExpiresAt: '2026-12-30T00:00:00.000Z' })]), card({ accounts }), signIn(accounts)).view.accounts
    expect(Object.fromEntries(rows.map((row) => [row.key, [row.loginExpiresAt, row.longToken?.until, row.keyReplaceable === true]]))).toEqual({
      'claude:full': ['2027-01-09T00:00:00.000Z', undefined, false],
      'claude:token': [null, '2027-05-01T00:00:00.000Z', true],
      'claude:hand': [null, null, true],
      // The shared folder never takes a token in place (`tokenFolder`).
      'claude:global': [null, null, false],
      'claude:key': [null, undefined, true],
      'claude:older': [null, undefined, false],
    })
  })

  it('marks a folder there whose link by hand it outgrew (EKR-202)', () => {
    const accounts = [account('resigned', { outgrown: 'team' }), account('folder')]
    const view = machineAccountView(hub([entry('team'), entry('folder')]), card({ accounts }), signIn(accounts))
    expect([...view.outgrown]).toEqual([['claude:resigned', 'team']])
    expect(view.linked.size).toBe(0)
  })

  it("names a key folder the machine told no hub folder of by the hub's folder of the same print, a nameless signed-out one by its folder (EKR-155)", () => {
    const held = (print: string) => ({ kind: 'openai' as const, tail: 'a1f3', print })
    const accounts = [
      account('copy', { agent: 'codex', email: null, name: 'Copied name', heldKey: held('p1') }),
      account('other', { agent: 'codex', email: null, heldKey: held('p2') }),
      account('codex-2', { agent: 'codex', email: null, signedIn: false }),
    ]
    const hubKey = entry('team', { agent: 'codex', name: 'Team key', apiKey: true, heldKey: held('p1'), status: { loggedIn: true, authMethod: 'apiKey', email: null, orgName: null, subscriptionType: null } })
    const view = machineAccountView(hub([hubKey]), card({ accounts }), signIn(accounts))
    expect(view.view.accounts.map((each) => [each.key, each.name])).toEqual([['codex:copy', 'Team key'], ['codex:other', null], ['codex:codex-2', 'codex-2']])
    expect([...view.hubFolders]).toEqual([['codex:copy', 'team']])
  })

  it('names a nameless signed-out shared folder by its path, not its key (BTN-2588)', () => {
    const accounts = [account('global', { email: null, signedIn: false })]
    const view = machineAccountView(hub([]), card({ accounts }), signIn(accounts))
    expect(view.view.accounts.map((each) => each.name)).toEqual(['~/.claude'])
  })

  it("carries a folder being removed there and the machine's VS Code by the view's keys (BTN-1584)", () => {
    const accounts = [account('folder', { removing: true }), account('other')]
    const apps = [{ app: 'vscode' as const, account: 'other', dir: '/home/example/.claude-other', error: null, sessions: [{ name: 'Chat', session: 's9', account: 'other', status: null }] }]
    const view = machineAccountView(hub([]), card({ accounts, apps }), signIn(accounts))
    expect(view.view.accounts.map((each) => [each.key, each.removing])).toEqual([['claude:folder', true], ['claude:other', false]])
    expect(view.view.apps).toEqual([{ ...apps[0], account: 'claude:other', sessions: [{ ...apps[0]!.sessions[0], account: 'claude:other' }] }])
  })

  it("takes the machine's pool and each folder's projects by the view's keys, so the menu refuses a removal the machine would (EKR-168)", () => {
    const accounts = [account('opencode-2', { agent: 'opencode' }), account('work', { projects: ['p1'] }), account('spare'), account('gone')]
    const pool = [
      { project: null, provider: 'opencode', account: 'opencode-2' },
      { project: null, provider: 'claude', account: 'spare', byDefault: true as const },
      { project: 'p2', provider: 'claude', account: 'elsewhere' },
    ]
    const view = machineAccountView(hub([]), card({ accounts, pool }), signIn(accounts))
    expect(view.view.pool).toEqual([
      { project: null, provider: 'opencode', account: 'opencode:opencode-2' },
      { project: null, provider: 'claude', account: 'claude:spare', byDefault: true },
    ])
    expect(view.view.accounts.find((each) => each.key === 'claude:work')?.projects).toEqual(['p1'])
    expect(removeProblem(view.view, 'opencode:opencode-2')).toEqual(notice('account.sharedPool', { agent: 'opencode' }))
    expect(removeProblem(view.view, 'claude:work')).toEqual(notice('account.projectPool', { agent: 'claude', projects: ['p1'] }))
    expect(removeProblem(view.view, 'claude:spare')).toBeUndefined()
  })

  it("groups an OpenCode account by how the machine signed it in, ahead of the hub's folder (BTN-1982)", () => {
    const accounts = [
      account('gpt', { agent: 'opencode', email: null, openCode: { authMethod: 'oauth', providers: 'openai' } }),
      account('zen', { agent: 'opencode', email: 'zen@example.com', openCode: { authMethod: 'subscription_key', providers: null } }),
      account('old', { agent: 'opencode', email: 'old@example.com' }),
    ]
    const hubZen = entry('zen', { agent: 'opencode', status: { loggedIn: true, authMethod: 'oauth', email: 'zen@example.com', orgName: null, subscriptionType: 'openai' } })
    const hubOld = entry('old', { agent: 'opencode', status: { loggedIn: true, authMethod: 'oauth', email: 'old@example.com', orgName: null, subscriptionType: 'github-copilot' } })
    const view = machineAccountView(hub([hubZen, hubOld]), card({ accounts }), signIn(accounts))
    expect(view.view.accounts.map((each) => [each.key, accessOf(each)])).toEqual([['opencode:gpt', 'chatgpt'], ['opencode:zen', 'zen'], ['opencode:old', 'github']])
  })

  it('lists no hub account before the machine told its accounts', () => {
    const view = machineAccountView(hub([entry('john')]), card(), undefined)
    expect(view.view.accounts).toEqual([])
  })

  it("marks a folder on a long token with what the hub's snapshot says of its limits (BTN-1266, BTN-1267)", () => {
    const accounts = [account('alone', { longToken: true }), account('differs', { longToken: true }), account('plain'), account('out', { longToken: true, signedIn: false })]
    const told = [
      account('alone', { longToken: true, sessionsOnly: true }),
      account('differs', { longToken: true, limitsDiffer: true }),
      account('plain'),
      account('out', { longToken: true, signedIn: false, sessionsOnly: true }),
    ]
    const view = machineAccountView(hub([entry('john')]), card({ accounts }), signIn(told))
    expect([...view.tokens]).toEqual([
      ['claude:alone', { email: 'alone@example.com', sessionsOnly: true, limitsDiffer: false }],
      ['claude:differs', { email: 'differs@example.com', sessionsOnly: false, limitsDiffer: true }],
      ['claude:out', { email: 'out@example.com', sessionsOnly: false, limitsDiffer: false }],
    ])
  })
})

describe("an account by its folder's machine (BTN-2584)", () => {
  const AT = new Date('2026-12-20T12:00:00.000Z')
  const used = (value: AccountEntry | undefined) => value?.limits?.fiveHour?.usedPercentage
  const accounts = [account('token', { linked: 'john', longToken: true, limits: limits(61) }), account('john', { email: 'other@example.com', limits: limits(12) })]
  const desk = card({ accounts, active: 'token' })
  const state = {
    account: { ...hub([entry('john'), entry('jane', { limits: limits(80) })], 'jane'), headerLevels: { ABC: [{ account: 'john', source: 'project' }] } },
    ownMachine: 'hub', machineSignIns: [signIn(accounts)], config: { profiles: [], shared: {}, projects: {} },
  } as unknown as EvenKeelState

  it('is the hub account of the folder there, never of the same name, with the limits read there', () => {
    const of = (place: string) => placeAccount(state, [desk], { account: place, machine: 'm1' }, AT)
    expect([of('token')!.entry.key, used(of('token')!.entry), of('token')!.view]).toEqual(['john', 61, state.account])
    expect([of('john')!.entry.key, used(of('john')!.entry)]).toEqual(['claude:john', 12])
    expect(of('gone')).toBeUndefined()
    expect(used(placeAccount(state, [desk], { account: 'john' }, AT)!.entry)).toBe(5)
    // The cards not read yet, the hub's folder of the account stands.
    expect(placeAccount(state, [], { account: 'token', machine: 'm1' }, AT)!.entry.key).toBe('john')
  })

  it("gives the header the hub's account, in a machine's view the machine's of its launch", () => {
    expect(used(headerAccount(state, [desk], null, 'ABC', AT))).toBe(5)
    expect(used(headerAccount(state, [desk], null, undefined, AT))).toBe(80)
    expect(used(headerAccount(state, [desk], desk, 'ABC', AT))).toBe(61)
    expect(used(headerAccount(state, [desk], desk, undefined, AT))).toBe(61)
  })
})

describe('launchLevelsOn (BTN-2106)', () => {
  const claude = (key: string) => ({ profile: null, account: { provider: 'claude', key } })
  const headers = [{ account: 'sam', source: 'task' as const, task: 'ABC-5' }, { account: 'jane', source: 'project' as const }, { account: 'john', source: 'shared' as const }]
  const state = (runLevels: EvenKeelState['runLevels']) => ({
    account: { active: 'john', headerLevels: { ABC: headers } },
    config: { profiles: [], shared: { provider: 'claude', accounts: { claude: 'john' }, profile: null }, projects: { ABC: { provider: null, accounts: { claude: 'jane' }, profile: null } } },
    runLevels,
  }) as unknown as EvenKeelState

  it("is the hub's where the machine has no level of its own", () => {
    expect(launchLevelsOn(state(undefined), 'm1', 'ABC')).toEqual(headers)
    expect(launchLevelsOn(state({ other: { own: claude('ann'), projects: {} } }), 'm1', 'ABC')).toEqual(headers)
    expect(launchLevelsOn(state(undefined), 'm1', 'XYZ')).toEqual([{ account: 'john', source: 'shared' }])
  })

  it("puts the project's account there and the machine's in place of the hub's, the task's kept", () => {
    const levels = { m1: { own: claude('ann'), projects: { ABC: claude('kim') } } }
    expect(launchLevelsOn(state(levels), 'm1', 'ABC')).toEqual([headers[0], { account: 'kim', source: 'project' }, { account: 'ann', source: 'shared' }])
    expect(launchLevelsOn(state({ m1: { projects: { ABC: claude('john') } } }), 'm1', 'ABC')).toEqual([headers[0], { account: 'john', source: 'shared' }])
  })
})

describe('machineLevels', () => {
  const accounts = [account('folder', { email: 'john@example.com', limits: limits(37) })]
  const view = machineAccountView(hub([entry('john'), entry('jane'), entry('key', { apiKey: true })]), card({ accounts, active: 'folder' }), signIn(accounts))

  it("gives each hub level the machine's account of it, the shared one the machine's launch account", () => {
    const levels = machineLevels([
      { account: 'john', source: 'task', task: 'ABC-5' },
      { account: 'jane', source: 'project' },
      { account: 'key', source: 'shared' },
    ], view)
    expect(levels).toEqual([
      { account: 'claude:folder', source: 'task', task: 'ABC-5' },
      { account: 'hub:jane', source: 'project' },
    ])
  })

  it('takes a level naming a folder only the machine has, by the name alone (BTN-2617)', () => {
    const solo = [account('solo'), account('jane', { email: 'other@example.com' })]
    const own = machineAccountView(hub([entry('john'), entry('jane')]), card({ accounts: solo }), signIn(solo))
    expect(machineLevels([{ account: 'solo', source: 'project' }, { account: 'jane', source: 'shared' }], own)).toEqual([
      { account: 'claude:solo', source: 'project' },
      // The hub has a folder of this name: it means the hub's one, not the machine's.
      { account: 'hub:jane', source: 'shared' },
    ])
  })

  it('drops a level the machine has nothing of', () => {
    const none = machineAccountView(hub([entry('key', { apiKey: true })], 'key'), card(), signIn([]))
    expect(machineLevels([{ account: 'key', source: 'shared' }], none)).toEqual([])
  })
})

describe('machineUses', () => {
  it('names where the machine takes each account, Even Keel first, once each', () => {
    const accounts = [account('folder', { email: 'john@example.com' })]
    const view = machineAccountView(hub([entry('john'), entry('jane')]), card({ accounts, active: 'folder' }), signIn(accounts))
    const uses = machineUses({
      ABC: [{ account: 'john', source: 'task', task: 'ABC-5' }, { account: 'jane', source: 'project' }, { account: 'john', source: 'shared' }],
      XYZ: [{ account: 'jane', source: 'project' }, { account: 'john', source: 'shared' }],
    }, view)
    expect([...uses]).toEqual([
      ['claude:folder', [{ source: 'shared' }, { source: 'task', task: 'ABC-5' }]],
      ['hub:jane', [{ source: 'project', project: 'ABC' }, { source: 'project', project: 'XYZ' }]],
    ])
  })
})
