import { describe, expect, it } from 'vitest'
import type { AccountEntry, AccountLogin } from '../../src/account/model.js'
import type { MachineSignIn } from '../../src/state.js'
import { askedWays, folderWay, hubLoginFacts, hubSessionsOnly, loginAccess, machineGaps, machineLogin, machineLoginFacts, machineMarks, machineTokens, renewWay, type LoginState } from './machineSignIn.js'

const hub = (patch: Partial<AccountEntry> = {}): AccountEntry => ({
  key: 'john.doe@example.com', name: null, global: false, agent: 'claude',
  status: { loggedIn: true, authMethod: 'claude.ai', email: 'John.Doe@example.com', orgName: null, subscriptionType: 'max' },
  error: null, loginExpiresAt: null, needsLogin: false, sessions: [], projects: [], removing: false, configPending: false, apiKey: false,
  limits: null, usage: { state: 'ok', reason: null, since: null },
  ...patch,
} as AccountEntry)

const machine = (patch: Partial<MachineSignIn> = {}): MachineSignIn => ({
  machine: 'machine-1', name: 'Example laptop', online: true, accounts: [], login: null, missing: [], ...patch,
})

describe('a hub account on the machines elsewhere', () => {
  it('names each machine where the account is not signed in, its own signed-out folder if it has one', () => {
    const machines = [
      machine(),
      machine({ machine: 'machine-2', name: 'Example desktop', online: false, accounts: [{ key: 'work', agent: 'claude', email: 'john.doe@example.com', signedIn: false }] }),
      machine({ machine: 'machine-3', accounts: [{ key: 'other', agent: 'claude', email: 'john.doe@example.com', signedIn: true }] }),
      machine({ machine: 'machine-4', accounts: [{ key: 'john.doe@example.com', agent: 'claude', email: null, signedIn: false }], missing: ['claude'] }),
      machine({ machine: 'machine-5', accounts: [{ key: 'codex', agent: 'codex', email: 'john.doe@example.com', signedIn: true }] }),
    ]
    expect(machineGaps(hub(), machines)).toEqual([
      { machine: 'machine-1', name: 'Example laptop', online: true, noCli: false },
      { machine: 'machine-2', name: 'Example desktop', online: false, account: 'work', noCli: false },
      { machine: 'machine-4', name: 'Example laptop', online: true, account: 'john.doe@example.com', noCli: true },
      { machine: 'machine-5', name: 'Example laptop', online: true, noCli: false },
    ])
  })

  it("offers the machine's CLI folder not added when it is signed in as the same account, and adds it with no sign-in (BTN-1568)", () => {
    const globals = [{ key: 'global', agent: 'claude', email: 'john.doe@example.com' }, { key: 'codex', agent: 'codex', email: 'john.doe@example.com' }]
    const [gap] = machineGaps(hub(), [machine({ globals })])
    expect(gap).toEqual({ machine: 'machine-1', name: 'Example laptop', online: true, global: 'global', noCli: false })
    const other = [{ key: 'global', agent: 'claude', email: 'jane.roe@example.com' }]
    const [plain] = machineGaps(hub(), [machine({ globals: other })])
    expect(plain).toEqual({ machine: 'machine-1', name: 'Example laptop', online: true, noCli: false })
  })

  it('offers a subscription whose sign-in ran out on the hub or is on a long token there (BTN-2599)', () => {
    const machines = [machine()]
    const out = hub({ needsLogin: true, status: null, lastEmail: 'john.doe@example.com' })
    expect(machineGaps(out, machines).map((gap) => gap.machine)).toEqual(['machine-1'])
    expect(machineGaps(hub({ longToken: { until: null } }), machines).map((gap) => gap.machine)).toEqual(['machine-1'])
  })

  it('offers nothing for a key, a cloud, an account of no known e-mail, or with no machines', () => {
    const machines = [machine()]
    expect(machineGaps(hub({ status: null }), machines)).toEqual([])
    expect(machineGaps(hub({ apiKey: true }), machines)).toEqual([])
    expect(machineGaps(hub({ cloud: { cloud: 'bedrock' } as unknown as AccountEntry['cloud'] }), machines)).toEqual([])
    expect(machineGaps(hub(), undefined)).toEqual([])
  })

  it('names the machines that run the account on a long token, and none where a full sign-in is there too (BTN-1002)', () => {
    const onToken = { key: 'token', agent: 'claude', email: 'john.doe@example.com', signedIn: true, longToken: true as const }
    const full = { key: 'full', agent: 'claude', email: 'john.doe@example.com', signedIn: true }
    const machines = [
      machine({ accounts: [onToken] }),
      machine({ machine: 'machine-2', accounts: [onToken, full] }),
      machine({ machine: 'machine-3', accounts: [{ ...onToken, email: 'jane.roe@example.com' }] }),
      machine({ machine: 'machine-4', accounts: [{ ...onToken, signedIn: false }] }),
    ]
    expect(machineTokens(hub(), machines)).toEqual([{ machine: 'machine-1', name: 'Example laptop', sessionsOnly: false }])
    expect(machineGaps(hub(), machines).map((gap) => gap.machine)).toEqual(['machine-3', 'machine-4'])
  })

  it("says which machines' tokens nobody polls for, under a hub folder signed out too (BTN-1266)", () => {
    const alone = { key: 'token', agent: 'claude', email: 'john.doe@example.com', signedIn: true, longToken: true as const, sessionsOnly: true as const }
    const signedOut = hub({ needsLogin: true, status: { loggedIn: false, authMethod: null, email: null, orgName: null, subscriptionType: null }, lastEmail: 'john.doe@example.com' })
    expect(machineTokens(signedOut, [machine({ accounts: [alone] })])).toEqual([{ machine: 'machine-1', name: 'Example laptop', sessionsOnly: true }])
  })

  it('marks a hub long-token folder while no Claude folder of the hub is on a full sign-in (BTN-1266)', () => {
    const token = hub({ key: 'token', status: { loggedIn: true, authMethod: 'oauth_token', email: null, orgName: null, subscriptionType: null }, longToken: { until: null } })
    expect(hubSessionsOnly(token, [token])).toBe(true)
    expect(hubSessionsOnly(token, [token, hub({ needsLogin: true })])).toBe(true)
    expect(hubSessionsOnly(token, [token, hub({ agent: 'codex' })])).toBe(true)
    expect(hubSessionsOnly(token, [token, hub()])).toBe(false)
    expect(hubSessionsOnly(hub(), [hub()])).toBe(false)
  })

  it("drops the mark once a machine's full sign-in of the folder's account polls it (BTN-2584)", () => {
    const token = hub({ key: 'token', longToken: { until: null } })
    const there = (patch: Record<string, unknown>) => [machine({ accounts: [{ key: 'full', agent: 'claude', email: null, signedIn: true, ...patch }] })]
    expect(hubSessionsOnly(token, [token], there({ linked: 'token' }))).toBe(false)
    expect(hubSessionsOnly(token, [token], there({ hubKeys: ['token'] }))).toBe(false)
    expect(hubSessionsOnly(token, [token], there({ linked: 'token', longToken: true }))).toBe(true)
    expect(hubSessionsOnly(token, [token], there({ linked: 'token', signedIn: false }))).toBe(true)
    expect(hubSessionsOnly(token, [token], there({ linked: 'other' }))).toBe(true)
  })
})

describe("the machines column of a hub account (BTN-1309)", () => {
  const signed = (patch: Partial<MachineSignIn['accounts'][number]> = {}) => ({ key: 'work', agent: 'claude', email: 'john.doe@example.com', signedIn: true, ...patch })

  it('names each machine the account is on: signed in, on a long token only, or its folder signed out there', () => {
    const machines = [
      machine({ accounts: [signed()] }),
      machine({ machine: 'machine-2', name: 'Example desktop', accounts: [signed({ longToken: true })] }),
      machine({ machine: 'machine-3', name: 'Example node', online: false, accounts: [signed({ key: 'old', signedIn: false })] }),
      machine({ machine: 'machine-4', accounts: [signed({ longToken: true }), signed({ key: 'full' })] }),
      machine({ machine: 'machine-5', accounts: [signed({ email: 'jane.roe@example.com' }), signed({ agent: 'codex' })] }),
      machine({ machine: 'machine-6' }),
    ]
    expect(machineMarks(hub(), [hub()], machines)).toEqual([
      { machine: 'machine-1', name: 'Example laptop', online: true, kind: 'in', sessionsOnly: false },
      { machine: 'machine-2', name: 'Example desktop', online: true, kind: 'token', sessionsOnly: false },
      { machine: 'machine-3', name: 'Example node', online: false, kind: 'out', account: 'old', sessionsOnly: false },
      { machine: 'machine-4', name: 'Example laptop', online: true, kind: 'in', sessionsOnly: false },
    ])
  })

  it("takes a signed-out folder of the hub's key whose e-mail the machine does not know", () => {
    const machines = [machine({ accounts: [{ key: 'john.doe@example.com', agent: 'claude', email: null, signedIn: false }] })]
    expect(machineMarks(hub(), [hub()], machines).map((mark) => [mark.kind, mark.account])).toEqual([['out', 'john.doe@example.com']])
  })

  it('says a token nobody polls for, and knows a signed-out hub folder by its last e-mail (BTN-1266)', () => {
    const signedOut = hub({ needsLogin: true, status: { loggedIn: false, authMethod: null, email: null, orgName: null, subscriptionType: null }, lastEmail: 'john.doe@example.com' })
    const machines = [machine({ accounts: [signed({ longToken: true, sessionsOnly: true })] })]
    expect(machineMarks(signedOut, [signedOut], machines).map((mark) => [mark.kind, mark.sessionsOnly])).toEqual([['token', true]])
  })

  it('names a machine for a key folder by the machine\'s hubKeys, as the chain does (EKR-169)', () => {
    const key = hub({ key: 'copilot', agent: 'copilot', apiKey: true, status: null })
    const machines = [machine({ accounts: [signed({ key: 'there', agent: 'copilot', email: null, hubKeys: ['copilot'] })] })]
    expect(machineMarks(key, [key], machines).map((mark) => [mark.machine, mark.kind])).toEqual([['machine-1', 'in']])
    expect(machineMarks(hub({ key: 'other', agent: 'copilot', apiKey: true }), [], machines)).toEqual([])
  })

  it('marks nothing for a key, a cloud or an unknown e-mail, nor under a hub long token beside its full sign-in', () => {
    const machines = [machine({ accounts: [signed()] })]
    expect(machineMarks(hub({ apiKey: true }), [], machines)).toEqual([])
    expect(machineMarks(hub({ status: null }), [], machines)).toEqual([])
    const token = hub({ key: 'token', longToken: { until: null } })
    expect(machineMarks(token, [token, hub()], machines)).toEqual([])
    expect(machineMarks(token, [token], machines)).toHaveLength(1)
    expect(machineMarks(hub(), [hub()], undefined)).toEqual([])
  })
})

describe('a sign-in on a machine under way', () => {
  it("finds the machine's sign-in under way", () => {
    const login = { agent: 'claude', target: null, startedAt: '2026-11-17T10:00:00.000Z', urls: [], deviceCode: null, output: '', error: null, codeSent: false }
    expect(machineLogin([machine(), machine({ machine: 'machine-2', login })])?.machine).toBe('machine-2')
    expect(machineLogin([machine()])).toBeUndefined()
  })
})

describe('the way of a sign-in again (BTN-2601)', () => {
  it('asks only for an agent with several ways whose folder names none', () => {
    expect(askedWays('opencode', undefined)).toEqual(['chatgpt', 'copilot'])
    expect(askedWays('opencode', 'copilot')).toBeNull()
    expect(askedWays('claude', undefined)).toBeNull()
    expect(askedWays('copilot', undefined)).toBeNull()
  })

  it("goes by ChatGPT for a revoked ChatGPT sign-in of OpenCode, else by the folder's own way", () => {
    const revoked = { state: 'ok', reason: { code: 'usage.chatGptRevoked', params: {} }, since: null } as const
    expect(renewWay(hub({ agent: 'opencode', usage: revoked }))).toBe('chatgpt')
    expect(renewWay(hub({ agent: 'opencode', signInMethod: 'copilot' }))).toBe('copilot')
    expect(renewWay(hub({ agent: 'codex', usage: revoked }))).toBeUndefined()
  })

  it.each(['usage.chatGptRevoked', 'usage.chatGptExpired', 'usage.copilotSignIn'] as const)('knows a folder with no e-mail that reads %s for a subscription (BTN-2625)', (code) => {
    const usage = { state: 'off', reason: { code, params: {} }, since: null } as const
    expect(folderWay({ key: 'work', agent: 'codex', email: null, usage }, [])).toBe('subscription')
  })

  it("carries the way to a machine: in the folder's own, or the hub account's for a new one", () => {
    const account = hub({ agent: 'opencode', signInMethod: 'chatgpt' })
    const folder = { key: 'work', agent: 'opencode', email: 'john.doe@example.com', signedIn: false, signInMethod: 'copilot' }
    const [own, anew] = machineGaps(account, [machine({ accounts: [folder] }), machine({ machine: 'machine-2' })])
    expect(own).toMatchObject({ account: 'work', method: 'copilot' })
    expect(anew).toMatchObject({ method: 'chatgpt' })
    expect(machineMarks(account, [account], [machine({ accounts: [folder] })])).toMatchObject([{ kind: 'out', account: 'work', method: 'copilot' }])
  })
})

describe("a machine's signed-out folder (BTN-1585)", () => {
  const folder = (patch: Partial<MachineSignIn['accounts'][number]> = {}) => ({ key: 'work', agent: 'codex', email: null, signedIn: false, ...patch })

  it('signs a subscription folder in through a browser, known by the e-mail it last had', () => {
    expect(folderWay(folder({ email: 'john.doe@example.com' }), [])).toBe('subscription')
  })

  it('gives a key, a cloud or a long token no browser sign-in: by what the machine tells or by the hub folder of the same key', () => {
    expect(folderWay(folder({ paysPerToken: true, email: 'john.doe@example.com' }), [])).toBe('key')
    expect(folderWay(folder({ longToken: true, email: 'john.doe@example.com' }), [])).toBe('token')
    expect(folderWay(folder(), [hub({ key: 'work', agent: 'codex', apiKey: true, status: null })])).toBe('key')
    expect(folderWay(folder({ agent: 'claude' }), [hub({ key: 'work', cloud: { cloud: 'bedrock' } as AccountEntry['cloud'] })])).toBe('key')
    expect(folderWay(folder({ agent: 'claude' }), [hub({ key: 'work', longToken: { until: null } })])).toBe('token')
  })

  it('takes a new key for a folder that says its own can be replaced, one not paid per token too (BTN-2626)', () => {
    expect(folderWay(folder({ agent: 'opencode', signedIn: true, keyReplaceable: true }), [])).toBe('key')
  })

  it("asks how a folder signs in when neither the machine nor the hub tells: no e-mail, no hub folder of the key's kind", () => {
    expect(folderWay(folder(), [])).toBe('unknown')
    expect(folderWay(folder(), [hub({ key: 'work', agent: 'claude', apiKey: true })])).toBe('unknown')
  })
})

describe('what a sign-in on a machine names (BTN-1585)', () => {
  const login = (patch: Partial<NonNullable<MachineSignIn['login']>> = {}): NonNullable<MachineSignIn['login']> =>
    ({ agent: 'codex', target: 'work', startedAt: '2026-11-17T10:00:00.000Z', urls: [], deviceCode: null, output: '', error: null, codeSent: false, ...patch })

  it("names the provider by the agent and its way: Claude's subscription, ChatGPT, GitHub", () => {
    expect(loginAccess('claude')).toBe('claudeSubscription')
    expect(loginAccess('codex')).toBe('chatgpt')
    expect(loginAccess('opencode', 'chatgpt')).toBe('chatgpt')
    expect(loginAccess('opencode', 'none')).toBe('zen')
    expect(loginAccess('opencode', 'copilot')).toBe('github')
    expect(loginAccess('copilot')).toBe('github')
  })

  const accounts = [{ key: 'work', agent: 'codex', email: 'john.doe@example.com', signedIn: false }, { key: 'spare', agent: 'codex', email: null, signedIn: false }]
  const on = machine({ login: login(), accounts, active: 'spare' })
  const hubWork = (patch: Partial<AccountEntry> = {}) =>
    hub({ key: 'hub-work', agent: 'codex', status: { loggedIn: true, authMethod: 'chatgpt', email: 'john.doe@example.com', orgName: null, subscriptionType: null }, ...patch })

  /** Project ABC on Claude, its Codex account the hub's `hub-work`, with ABC-1 in the chain and ABC-9 in the backlog. */
  const state = (hubAccounts: AccountEntry[], patch: Partial<Record<keyof LoginState, unknown>> = {}): LoginState => ({
    account: { accounts: hubAccounts },
    chain: { active: [], projects: { ABC: { order: ['ABC-1'], waiting: [], backlog: ['ABC-9'] } } },
    config: { shared: { accounts: { claude: 'global', codex: 'codex' } }, projects: { ABC: { accounts: { codex: 'hub-work' } } } },
    runs: {}, sessions: [], taskSessions: {},
    ...patch,
  }) as unknown as LoginState
  const used = (hubAccounts: AccountEntry[], patch: Partial<Record<keyof LoginState, unknown>> = {}, at = on) => machineLoginFacts(at, state(hubAccounts, patch))?.used

  it("names the folder, its e-mail, and whether the chain's tasks there take it: the machine's own launch account or a hub folder of a project", () => {
    expect(machineLoginFacts(on, state([hubWork()]))).toMatchObject({ access: 'chatgpt', folder: 'work', account: { email: 'john.doe@example.com' }, used: false })
    expect(used([hubWork({ projects: ['p1'] })])).toBe(true)
    expect(used([], {}, machine({ login: login({ target: 'spare' }), accounts, active: 'spare' }))).toBe(true)
  })

  it('names the folder a token is issued into, which the sign-in has no target for (BTN-2562)', () => {
    const issuing = machine({ login: login({ target: null, token: { folder: 'work' } }), accounts })
    expect(machineLoginFacts(issuing, state([hubWork()]))).toMatchObject({ folder: 'work', account: { email: 'john.doe@example.com' } })
  })

  describe("a long token issued for the hub's account (BTN-2678)", () => {
    const work = (patch: Partial<AccountEntry> = {}) => hub({ key: 'hub-work', name: 'Work', ...patch })
    const there = { key: 'john', agent: 'claude', email: 'john.doe@example.com', signedIn: true }
    const issuing = (into: string | null, accounts = [there]) => machine({ login: login({ agent: 'claude', target: null, token: { account: 'hub-work' }, into }), accounts })

    it("names the account and the machine's folder of it, whose full sign-in the token takes over", () => {
      expect(machineLoginFacts(issuing('john'), state([work()]))).toMatchObject({
        folder: 'john', account: { name: 'Work', email: 'John.Doe@example.com' }, toToken: true,
      })
    })

    it('says a new folder where the machine has none of the account', () => {
      expect(machineLoginFacts(issuing(null, []), state([work()]))).toMatchObject({ folder: null, account: { name: 'Work' }, toToken: false })
    })

    it('names the account alone while its e-mail is not known', () => {
      const unknown = work({ status: null })
      expect(machineLoginFacts(issuing(null, []), state([unknown]))).toMatchObject({ account: { name: 'Work', email: null } })
    })

    it('says nothing of a takeover for a folder already on a token or signed out', () => {
      expect(machineLoginFacts(issuing('john', [{ ...there, longToken: true } as typeof there]), state([work()]))?.toToken).toBe(false)
      expect(machineLoginFacts(issuing('john', [{ ...there, signedIn: false }]), state([work()]))?.toToken).toBe(false)
    })

    it('tells no folder where the machine does not say where the token goes', () => {
      const older = machine({ login: login({ agent: 'claude', target: null, token: { account: 'hub-work' } }), accounts: [there] })
      expect(machineLoginFacts(older, state([work()]))?.folder).toBeUndefined()
    })
  })

  it('names a renewal by the e-mail it must be of, a folder that tells nothing else included', () => {
    const renewing = machine({ login: login({ target: 'spare', as: 'jane.roe@example.com' }), accounts })
    expect(machineLoginFacts(renewing, state([]))?.account).toEqual({ name: 'jane.roe@example.com', email: 'jane.roe@example.com' })
  })

  it('names the account a new folder is for by what the window was opened with, and none with nothing chosen', () => {
    const adding = machine({ login: login({ target: null }), accounts: [] })
    expect(machineLoginFacts(adding, state([hubWork({ name: 'Work' })]), 'hub-work')).toMatchObject({ account: { name: 'Work', email: 'john.doe@example.com' } })
    expect(machineLoginFacts(adding, state([hubWork()]))?.account).toBeNull()
  })

  describe('a sign-in on the hub', () => {
    const work = (patch: Partial<AccountEntry> = {}) => hub({ key: 'hub-work', name: 'Work', ...patch })
    const under = (patch: Partial<AccountLogin>) => login({ agent: 'claude', target: null, ...patch }) as unknown as AccountLogin

    it('names the account and folder of a renewal, by the e-mail the sign-in must be of', () => {
      expect(hubLoginFacts(under({ target: 'hub-work', as: 'john.doe@example.com' }), [work()])).toMatchObject({
        folder: 'hub-work', account: { name: 'Work', email: 'john.doe@example.com' }, toToken: false,
      })
    })

    it('names the account a token is said to be of, and the folder it goes into', () => {
      const facts = hubLoginFacts(under({ token: { sameAs: 'hub-work' }, into: 'hub-work' }), [work()])
      expect(facts).toMatchObject({ folder: 'hub-work', account: { name: 'Work' }, toToken: true })
    })

    it("takes a token folder's e-mail from the account its token is of", () => {
      const onToken = hub({ key: 'spare', name: 'Spare', status: { loggedIn: true, authMethod: 'oauth_token', email: null, orgName: null, subscriptionType: null }, longToken: { until: null, account: { account: 'u1', email: 'jane.roe@example.com' } } })
      const facts = hubLoginFacts(under({ target: 'spare', token: { folder: 'spare', replace: true }, into: 'spare' }), [onToken])
      expect(facts).toMatchObject({ account: { email: 'jane.roe@example.com' }, toToken: false })
    })

    it('knows no account for a new one', () => {
      expect(hubLoginFacts(under({}), [work()])).toMatchObject({ folder: null, account: null, toToken: false })
    })
  })

  describe("a task's own account (EKR-207)", () => {
    const codex = (patch = {}) => ({ provider: 'codex', model: null, effort: null, ...patch })

    it("takes it when an open chain task's run names its provider, the project's account of it or the shared one", () => {
      expect(used([hubWork()], { runs: { ABC: { 'ABC-1': codex() } } })).toBe(true)
      expect(used([hubWork({ key: 'codex' })], { runs: { ABC: { 'ABC-1': codex() } }, config: { shared: { accounts: { codex: 'codex' } }, projects: { ABC: { accounts: {} } } } })).toBe(true)
      expect(used([hubWork()], { runs: { ABC: { 'ABC-1': { provider: null, model: null, effort: 'high' } } } })).toBe(false)
    })

    it('takes it for a task that waits on a blocker or runs in a lane', () => {
      const runs = { ABC: { 'ABC-2': codex() } }
      expect(used([hubWork()], { runs, chain: { active: [], projects: { ABC: { order: [], waiting: ['ABC-2'], backlog: [] } } } })).toBe(true)
      expect(used([hubWork()], { runs, chain: { active: [{ project: 'ABC', current: { task: 'ABC-2', sessionId: null, since: '' } }], projects: {} } })).toBe(true)
    })

    it('does not count a backlog task, nor one pinned to other machines or of a project whose pool lacks this one', () => {
      expect(used([hubWork()], { runs: { ABC: { 'ABC-9': codex() } } })).toBe(false)
      expect(used([hubWork()], { runs: { ABC: { 'ABC-1': codex({ machines: ['machine-2'] }) } } })).toBe(false)
      expect(used([hubWork()], { runs: { ABC: { 'ABC-1': codex({ machines: ['machine-1'] }) } } })).toBe(true)
      expect(used([hubWork()], { runs: { ABC: { 'ABC-1': codex() } }, pools: { ABC: ['machine-2'] } })).toBe(false)
    })

    it('takes it when a session on this machine runs or waits on it, by the e-mail or the hub folder it names', () => {
      const of = (patch = {}) => ({ task: 'ABC-1', sessionId: 's1', agent: 'codex', account: 'John.Doe@example.com', lamp: 'waiting', ...patch })
      const ran = (at: string | undefined) => ({ 'ABC-1': [{ sessionId: 's1', machine: at }] })
      expect(used([hubWork()], { sessions: [of()], taskSessions: ran('machine-1') })).toBe(true)
      expect(used([hubWork()], { sessions: [of({ account: 'hub-work' })], taskSessions: ran('machine-1') })).toBe(true)
      expect(used([hubWork()], { sessions: [of()], taskSessions: ran('machine-2') })).toBe(false)
      expect(used([hubWork()], { sessions: [of()], taskSessions: ran(undefined) })).toBe(false)
      expect(used([hubWork()], { sessions: [of({ agent: 'claude' })], taskSessions: ran('machine-1') })).toBe(false)
      expect(used([hubWork()], { sessions: [of({ lamp: 'finished' })], taskSessions: ran('machine-1') })).toBe(false)
    })

    it("knows the hub's folder by the machine's hubKeys where no e-mail tells it", () => {
      const linked = machine({ login: login(), accounts: [{ key: 'work', agent: 'codex', email: null, signedIn: false, hubKeys: ['hub-work'] }] })
      expect(used([hubWork({ status: null })], { runs: { ABC: { 'ABC-1': codex() } } }, linked)).toBe(true)
      expect(used([hubWork({ status: null })], {}, linked)).toBe(false)
    })

    it('tells nothing where it cannot be known: a new account, a folder of no hub account, a session of an unread account', () => {
      expect(machineLoginFacts(machine({ login: login({ target: null }), accounts }), state([hubWork()]))).toMatchObject({ folder: null, account: null, used: null })
      expect(used([])).toBeNull()
      expect(used([hubWork()], {
        sessions: [{ task: 'ABC-1', sessionId: 's1', agent: 'codex', account: null, lamp: 'working' }], taskSessions: { 'ABC-1': [{ sessionId: 's1', machine: 'machine-1' }] },
      })).toBeNull()
    })
  })
})
