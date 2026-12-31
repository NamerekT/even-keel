import { describe, expect, it } from 'vitest'
import type { ActiveChain } from '../chain/dispatcher.js'
import type { AgentEntry } from '../sessions/agents.js'
import {
  accountId,
  chatBlock,
  extraFree,
  folderName,
  isApiKey,
  launchBlock,
  liveSessions,
  loginBlock,
  loginBlockNotice,
  loginCode,
  loginUrls,
  needsLogin,
  parseAuthStatus,
  parseCredentialTimes,
  removeProblem,
  renewBlock,
  secondFreeProblem,
  switchProblem,
  takesShared,
  withIdentity,
  type AccountEntry,
  type AccountView,
  type AccountStatus,
} from './model.js'
import { englishOf, notice, textNotice, type Notice } from '../notice/notice.js'

const say = (notice: Notice | undefined) => (notice === undefined ? undefined : englishOf(notice))

const signedIn = (email: string | null = 'john.doe@example.com'): AccountStatus => ({
  loggedIn: true,
  authMethod: 'claude.ai',
  email,
  orgName: null,
  subscriptionType: 'max',
})

const entry = (patch: Partial<AccountEntry>): AccountEntry => ({
  key: 'global',
  name: null,
  global: true,
  agent: 'claude',
  status: signedIn(),
  error: null,
  loginExpiresAt: '2026-10-27T10:00:00.000Z',
  needsLogin: false,
  sessions: [],
  projects: [],
  removing: false,
  configPending: false,
  apiKey: false,
  limits: null,
  usage: { state: 'ok', reason: null, since: null },
  ...patch,
})

describe('API accounts', () => {
  const keyed = (authMethod: string): AccountStatus => ({ loggedIn: true, authMethod, email: null, orgName: null, subscriptionType: null })

  it('is an account that signs in with a key or a key helper, not with claude.ai', () => {
    expect(isApiKey(keyed('api_key'))).toBe(true)
    expect(isApiKey(keyed('api_key_helper'))).toBe(true)
    expect(isApiKey(signedIn())).toBe(false)
    expect(isApiKey(null)).toBe(false)
  })

  it('is named by its folder in place of the e-mail it has none of', () => {
    expect(withIdentity(keyed('api_key'), 'api-work').email).toBe('api-work')
    expect(withIdentity(signedIn(), 'work').email).toBe('john.doe@example.com')
    expect(withIdentity({ ...keyed('api_key'), loggedIn: false }, 'api-work').email).toBeNull()
  })
})

const view = (patch: Partial<AccountView>): AccountView => ({
  active: 'global',
  accounts: [entry({}), entry({ key: 'work', global: false, status: signedIn('jane.roe@example.com') })],
  login: null,
  loginBlock: null,
  apps: [],
  pool: [],
  missing: [],
  ...patch,
})

describe('parseAuthStatus', () => {
  it('reads a signed-in account', () => {
    const text = JSON.stringify({
      loggedIn: true,
      authMethod: 'claude.ai',
      apiProvider: 'firstParty',
      email: 'john.doe@example.com',
      orgId: '00000000-0000-4000-8000-000000000000',
      orgName: 'Example Org',
      subscriptionType: 'max',
    })
    expect(parseAuthStatus(text)).toEqual({
      loggedIn: true,
      authMethod: 'claude.ai',
      email: 'john.doe@example.com',
      orgName: 'Example Org',
      subscriptionType: 'max',
    })
  })

  it('reads a signed-out answer with the fields missing', () => {
    expect(parseAuthStatus('{\n  "loggedIn": false,\n  "authMethod": "none"\n}\n')).toEqual({
      loggedIn: false,
      authMethod: 'none',
      email: null,
      orgName: null,
      subscriptionType: null,
    })
  })

  it('refuses an answer that does not say whether it is signed in', () => {
    expect(() => parseAuthStatus('{"email":"john.doe@example.com"}')).toThrow(/loggedIn/)
    expect(() => parseAuthStatus('Not logged in')).toThrow(/auth status/)
    expect(() => parseAuthStatus('[]')).toThrow(/auth status/)
  })
})

describe('loginUrls', () => {
  it('picks the sign-in links out of the CLI output, without colours and in order', () => {
    const output = [
      '\u001b[2mOpening browser to sign in…\u001b[22m',
      'Browser didn\'t open? Use the url below to sign in:',
      '',
      '\u001b[36mhttps://claude.ai/oauth/authorize?code=true&client_id=abc&state=xyz\u001b[39m',
      'or https://example.com/manual.',
      'https://claude.ai/oauth/authorize?code=true&client_id=abc&state=xyz',
    ].join('\r\n')
    expect(loginUrls(output)).toEqual([
      'https://claude.ai/oauth/authorize?code=true&client_id=abc&state=xyz',
      'https://example.com/manual',
    ])
  })

  it('finds nothing in output without links', () => {
    expect(loginUrls('Waiting for the browser…')).toEqual([])
  })

  it('waits for the link to end, so a link cut by a chunk is not taken', () => {
    expect(loginUrls('visit:\nhttps://github.com/login/dev')).toEqual([])
    expect(loginUrls('visit https://github.com/login/device and enter code')).toEqual(['https://github.com/login/device'])
  })
})

describe('loginCode', () => {
  // `codex login --device-auth` of codex-cli 0.162.1, its format strings and colours as the binary has them.
  const codex = [
    '\u001b[94mWelcome to Codex [v\u001b[90m0.162.1\u001b[0m\u001b[94m]\u001b[0m',
    "\u001b[90mOpenAI's command-line coding agent\u001b[0m",
    '',
    'Follow these steps to sign in with ChatGPT using device code authorization:',
    '',
    '1. Open this link in your browser and sign in to your account',
    '   \u001b[94mhttps://auth.openai.com/codex/device\u001b[0m',
    '',
    '2. Enter this one-time code \u001b[90m(expires in 15 minutes)\u001b[0m',
    '   \u001b[94mK7QZ-4MXPT\u001b[0m',
    '',
    '\u001b[90mContinue only if you started this login in Codex. If a website or another person gave you this code, cancel.\u001b[0m',
    '',
  ].join('\n')

  it("takes Codex's one-time code from the line under its step", () => {
    expect(loginCode(codex)).toBe('K7QZ-4MXPT')
  })

  it("takes OpenCode's code from its Enter code line, ChatGPT's and Copilot's alike", () => {
    const output = ['┌  Add credential', '│', '●  Go to: https://github.com/login/device', '│', '●  Enter code: WDJB-MJHT', '│', '◒  Waiting for authorization...', ''].join('\r\n')
    expect(loginCode(output)).toBe('WDJB-MJHT')
  })

  it('waits for the line to end, so a code cut by a chunk is not taken', () => {
    expect(loginCode(codex.slice(0, codex.indexOf('4MXPT') + 2))).toBeNull()
  })

  it('finds nothing in output without a code', () => {
    expect(loginCode("Browser didn't open? Use the url below to sign in:\n\nhttps://claude.ai/oauth/authorize?code=true\n")).toBeNull()
    expect(loginCode(codex.slice(0, codex.indexOf('2. Enter')))).toBeNull()
  })
})

const agent = (patch: Partial<AgentEntry>): AgentEntry => ({
  cwd: 'C:\\repos\\example',
  kind: 'interactive',
  startedAt: 0,
  sessionId: '00000000-0000-4000-8000-000000000001',
  ...patch,
})

describe('liveSessions', () => {
  it('names the sessions of the account whose process is alive, whatever their state', () => {
    const agents = [
      agent({ name: 'ABC-1', kind: 'background', state: 'blocked', pid: 101, account: 'work' }),
      agent({ name: 'ABC-2', kind: 'background', state: 'done', pid: 102, account: 'work' }),
      agent({ sessionId: '12345678-0000-4000-8000-000000000009', pid: 103, account: 'work' }),
      agent({ name: 'ABC-4', pid: 104 }),
    ]
    expect(liveSessions(agents, 'work')).toEqual(['ABC-1', 'ABC-2', '12345678'])
    expect(liveSessions(agents, 'global')).toEqual(['ABC-4'])
  })

  it('names a session resting between turns', () => {
    expect(liveSessions([agent({ name: 'ABC-5', resting: true, account: 'codex' })], 'codex')).toEqual(['ABC-5'])
  })

  it('ignores records left behind by dead processes, even blocked or working ones', () => {
    const agents = [
      agent({ name: 'ABC-1', kind: 'background', state: 'blocked', account: 'work' }),
      agent({ name: 'ABC-2', kind: 'background', state: 'working', account: 'work' }),
    ]
    expect(liveSessions(agents, 'work')).toEqual([])
  })

  // BTN-1777: a Claude chat starts without a name, and the CLI lists it under its prompt, then under a kebab title.
  it("names a chat's session by its chat, not by the name the CLI lists it under", () => {
    const agents = [
      agent({ sessionId: 'chat-session', name: 'explain how git cherry-pick works', pid: 101, account: 'work' }),
      agent({ name: 'ABC-1', pid: 102, account: 'work' }),
    ]
    const chatName = (sessionId: string) => (sessionId === 'chat-session' ? 'Git cherry-pick explained' : undefined)
    expect(liveSessions(agents, 'work', chatName)).toEqual(['Git cherry-pick explained', 'ABC-1'])
  })
})

describe('loginBlock', () => {
  const chain = (paused: boolean, project = 'ABC'): ActiveChain => ({ project, current: null, paused, error: null })

  it('allows a sign-in with no chain or a paused one and every session idle or gone', () => {
    const agents = [
      agent({ name: 'ABC-1', status: 'idle' }),
      agent({ name: 'ABC-2', kind: 'background', status: 'idle', state: 'blocked' }),
      agent({ name: 'ABC-3', kind: 'background', status: 'idle', state: 'working' }),
      agent({ name: 'ABC-4', kind: 'background', status: 'busy', state: 'done' }),
      agent({ name: 'ABC-5', kind: 'background', status: 'busy', state: 'stopped' }),
    ]
    expect(loginBlock([], agents, 'global')).toBeNull()
    expect(loginBlock([chain(true), chain(true, 'XYZ')], agents, 'global')).toBeNull()
  })

  it('counts a session running a background command as busy', () => {
    const agents = [agent({ name: 'ABC-1', kind: 'background', status: 'shell', state: 'working' })]
    expect(loginBlock([], agents, 'global')?.sessions).toEqual([{ name: 'ABC-1', status: 'busy', waitingFor: null }])
  })

  it('names every running chain', () => {
    expect(loginBlock([chain(false), chain(true, 'DEF'), chain(false, 'XYZ')], [], 'global')).toEqual({ chains: ['ABC', 'XYZ'], sessions: [] })
    expect(say(loginBlockNotice({ chains: ['ABC', 'XYZ'], sessions: [] }))).toMatch(/ABC, XYZ/)
  })

  it('counts only the sessions of the active account', () => {
    const agents = [
      agent({ name: 'ABC-2', kind: 'background', status: 'busy', state: 'working', account: 'work' }),
      agent({ name: 'ABC-3', kind: 'background', status: 'busy', state: 'working' }),
    ]
    expect(loginBlock([], agents, 'work')?.sessions.map((session) => session.name)).toEqual(['ABC-2'])
    expect(loginBlock([], agents, 'global')?.sessions.map((session) => session.name)).toEqual(['ABC-3'])
  })

  it('names every session in the middle of a turn, with a task or without one', () => {
    const agents = [
      agent({ name: 'ABC-2', kind: 'background', status: 'busy', state: 'working' }),
      agent({ name: 'Scratch notes', status: 'waiting', waitingFor: 'permission' }),
      agent({ sessionId: '12345678-0000-4000-8000-000000000009', status: 'busy' }),
      agent({ name: 'ABC-6', status: 'idle' }),
    ]
    expect(loginBlock([chain(true)], agents, 'global')).toEqual({
      chains: [],
      sessions: [
        { name: 'ABC-2', status: 'busy', waitingFor: null },
        { name: 'Scratch notes', status: 'waiting', waitingFor: 'permission' },
        { name: '12345678', status: 'busy', waitingFor: null },
      ],
    })
  })

  it("names a busy chat's session by its chat (BTN-1777)", () => {
    const agents = [agent({ sessionId: 'chat-session', name: 'explain how git cherry-pick works', status: 'busy' })]
    const chatName = (sessionId: string) => (sessionId === 'chat-session' ? 'chat-0123456789ab' : undefined)
    expect(loginBlock([], agents, 'global', chatName)?.sessions.map((session) => session.name)).toEqual(['chat-0123456789ab'])
  })
})

describe('renewBlock', () => {
  const chains = { chains: ['p-1'], sessions: [] }
  const busy = { chains: ['p-1'], sessions: [{ name: 'ABC-2', status: 'busy' as const, waitingFor: null }] }

  it('lets a folder with no sign-in sign in again while a chain runs (BTN-1731)', () => {
    const signedOut = view({ loginBlock: chains, accounts: [entry({ status: { ...signedIn(), loggedIn: false } })] })
    const expired = view({ loginBlock: chains, accounts: [entry({ needsLogin: true })] })
    expect(renewBlock(signedOut, 'global')).toBeNull()
    expect(renewBlock(expired, 'global')).toBeNull()
  })

  it('still waits for the sessions in the middle of a turn in a folder with no sign-in', () => {
    const signedOut = view({ loginBlock: busy, accounts: [entry({ needsLogin: true })] })
    expect(renewBlock(signedOut, 'global')).toEqual({ chains: [], sessions: busy.sessions })
  })

  it('holds the active folder with a live sign-in while a chain runs, and never another folder', () => {
    const held = view({ loginBlock: chains })
    expect(renewBlock(held, 'global')).toEqual(chains)
    expect(renewBlock(held, 'work')).toBeNull()
    expect(renewBlock(view({}), 'global')).toBeNull()
  })
})

describe('loginBlockNotice', () => {
  it('names the running chain first, then the busy sessions', () => {
    expect(loginBlockNotice({ chains: ['p-1', 'p-2'], sessions: [] })).toEqual({ code: 'account.renewChainsRunning', params: { projects: ['p-1', 'p-2'] } })
    expect(say(loginBlockNotice({ chains: ['ABC'], sessions: [] }))).toBe(
      'Chain ABC is running: stop it, then sign in again',
    )
    expect(say(loginBlockNotice({ chains: ['ABC', 'XYZ'], sessions: [] }))).toBe('Chains ABC, XYZ are running: stop them, then sign in again')
    expect(
      say(
        loginBlockNotice({
          chains: [],
          sessions: [
            { name: 'ABC-2', status: 'busy', waitingFor: null },
            { name: 'Scratch notes', status: 'waiting', waitingFor: 'permission' },
          ],
        }),
      ),
    ).toBe('Sessions are in the middle of a turn (ABC-2, Scratch notes): sign in again once they finish')
  })
})

describe('launchBlock', () => {
  it('blocks Copilot-only OpenCode folders on Copilot Free alone, keeping paid, unread and mixed folders usable (BTN-574)', () => {
    const month = { usedPercentage: 10, resetsAt: '2026-12-01T00:00:00.000Z', left: 45 }
    const free = { fiveHour: null, sevenDay: null, month, updatedAt: '2026-11-20T00:00:00.000Z', source: 'api' as const, freePlan: true as const }
    const copilot = entry({ key: 'opencode', agent: 'opencode', status: { ...signedIn(null), subscriptionType: 'github-copilot' }, limits: free })
    const held = view({ accounts: [entry({}), copilot] })
    expect(launchBlock(held, copilot.key)).toEqual({ code: 'chain.opencodeCopilot', params: {} })
    expect(switchProblem(held, copilot.key)).toEqual({ code: 'chain.opencodeCopilot', params: {} })
    const { freePlan: _, ...paid } = free
    copilot.limits = paid
    expect(launchBlock(held, copilot.key)).toBeUndefined()
    expect(switchProblem(held, copilot.key)).toBeUndefined()
    copilot.limits = null
    expect(launchBlock(held, copilot.key)).toBeUndefined()
    copilot.limits = free
    copilot.status!.subscriptionType = 'github-copilot, openai'
    expect(launchBlock(held, copilot.key)).toBeUndefined()
    expect(switchProblem(held, copilot.key)).toBeUndefined()
    copilot.status!.subscriptionType = null
    expect(launchBlock(held, copilot.key)).toBeUndefined()
  })

  it('holds a chat off a Copilot Free folder and an extra free ChatGPT one, not off a plan the chain waits to retry (BTN-2716)', () => {
    const free = (key: string, email: string) => entry({ key, agent: 'codex', status: { ...signedIn(email), subscriptionType: 'free' } })
    const copilot = entry({
      key: 'opencode', agent: 'opencode', status: { ...signedIn(null), subscriptionType: 'github-copilot' },
      limits: { fiveHour: null, sevenDay: null, updatedAt: '2026-11-20T00:00:00.000Z', source: 'api', freePlan: true },
    })
    const lapsed = entry({ key: 'work', planLapsed: '2026-12-02T10:00:00.000Z' })
    const accounts = [free('codex', 'john@example.com'), free('codex-2', 'jane@example.com'), copilot, lapsed]
    expect(chatBlock(accounts, 'codex')).toBeUndefined()
    expect(chatBlock(accounts, 'codex-2')).toEqual({ code: 'account.extraFree', params: { account: 'john@example.com' } })
    expect(chatBlock(accounts, 'opencode')).toEqual({ code: 'account.opencodeCopilot', params: {} })
    expect(chatBlock(accounts, 'work')).toBeUndefined()
  })

  const login = { agent: 'claude', target: 'global', startedAt: '2026-09-27T10:00:00Z', urls: [], deviceCode: null, output: '', error: null, codeSent: false }

  it('lets sessions start when the active account is signed in or not known yet', () => {
    expect(launchBlock(view({}))).toBeUndefined()
    expect(launchBlock(view({ accounts: [entry({ status: null, error: textNotice('claude: auth status timed out') })] }))).toBeUndefined()
  })

  it('asks for a new key when the provider refused an API folder\'s key, not for a renewed login', () => {
    const refused = (keyReplaceable: boolean) => launchBlock(view({ accounts: [entry({ needsLogin: true, apiKey: true, keyReplaceable })] }))
    expect(refused(true)).toEqual({ code: 'account.keyRejected', params: { account: 'john.doe@example.com', agent: 'claude', folder: 'global' } })
    expect(say(refused(true))).toMatch(/replace it on the Accounts page/)
    expect(refused(false)).toEqual({ code: 'account.keyRejectedOutside', params: { account: 'john.doe@example.com' } })
    expect(say(refused(false))).not.toMatch(/Accounts page|login/)
  })

  it("names a long token's folder whose token was refused by the token's account (BTN-2707)", () => {
    const full = entry({ key: 'work', name: 'Work' })
    const token = entry({ needsLogin: true, status: { ...signedIn(null) }, longToken: { until: null, sameAs: 'work' } })
    expect(launchBlock(view({ accounts: [full, token] }))).toMatchObject({ params: { account: 'Work' } })
  })

  it('holds sessions back when the active account is signed out or its login ran out', () => {
    expect(say(launchBlock(view({ accounts: [entry({ status: { ...signedIn(), loggedIn: false }, needsLogin: true })] })))).toMatch(
      /not signed in/,
    )
    expect(say(launchBlock(view({ accounts: [entry({ needsLogin: true })] })))).toMatch(/login of john\.doe@example\.com has run out/)
  })

  it('names the signed-out account, for the hub to say which machine it is signed out on (BTN-2013)', () => {
    const out = { status: { ...signedIn(null), loggedIn: false }, needsLogin: true }
    const folder = { agent: 'claude', folder: 'global' }
    expect(launchBlock(view({ accounts: [entry({ ...out, name: 'Work' })] }))).toEqual(notice('account.signedOut', { account: 'Work', ...folder }))
    expect(launchBlock(view({ accounts: [entry({ ...out, lastEmail: 'jane.roe@example.com' })] }))).toEqual(notice('account.signedOut', { account: 'jane.roe@example.com', ...folder }))
    expect(launchBlock(view({ accounts: [entry(out)] }))).toEqual(notice('account.signedOut', { account: 'global', ...folder }))
  })

  it('names the agent and the folder of a login run out, for its sign-in to open at once (BTN-2560)', () => {
    expect(launchBlock(view({ accounts: [entry({ needsLogin: true })] }))).toEqual(notice('account.loginExpired', { account: 'john.doe@example.com', agent: 'claude', folder: 'global' }))
  })

  it('holds sessions back while the account\'s plan is refused, with what to do instead of a sign-in (BTN-2013)', () => {
    const lapsed = launchBlock(view({ accounts: [entry({ planLapsed: '2026-12-02T21:42:23.216Z' })] }))
    expect(lapsed).toEqual(notice('account.planLapsed', { account: 'john.doe@example.com' }))
    expect(say(lapsed)).toMatch(/claude\.ai/)
    expect(say(lapsed)).not.toMatch(/sign in on the Accounts page/)
  })

  it('holds a folder whose Copilot GitHub refuses, by a session or by the limits, unless it runs on another provider too (BTN-2729)', () => {
    const held = notice('account.copilotOff', { account: 'john.doe@example.com' })
    const off: UsageHealth = { state: 'stale', reason: notice('account.copilotOff', {}), since: null }
    const opencode = (providers: string) => ({ agent: 'opencode', status: { ...signedIn(), subscriptionType: providers } })
    expect(launchBlock(view({ accounts: [entry({ agent: 'copilot', planLapsed: '2026-12-31T10:00:00Z' })] }))).toEqual(held)
    expect(launchBlock(view({ accounts: [entry({ agent: 'copilot', usage: off })] }))).toEqual(held)
    expect(launchBlock(view({ accounts: [entry({ ...opencode('github-copilot'), usage: off })] }))).toEqual(held)
    expect(launchBlock(view({ accounts: [entry({ ...opencode('github-copilot,openrouter'), usage: off })] }))).toBeUndefined()
    expect(say(held)).toMatch(/Copilot/)
  })

  it('holds sessions back when the active folder is gone', () => {
    expect(say(launchBlock(view({ active: 'gone' })))).toMatch(/gone/)
  })

  it('holds sessions back only while the active account itself signs in, and not after it failed', () => {
    expect(say(launchBlock(view({ login })))).toMatch(/sign-in is in progress/)
    expect(launchBlock(view({ login: { ...login, error: textNotice('exited with code 1') } }))).toBeUndefined()
    expect(launchBlock(view({ login: { ...login, target: 'work' } }))).toBeUndefined()
    expect(launchBlock(view({ login: { ...login, target: null } }))).toBeUndefined()
  })

  it('judges the folder it is given rather than the active one: a Codex session starts in its own', () => {
    const codex = entry({ key: 'codex', status: { ...signedIn(), loggedIn: false }, needsLogin: true })
    expect(say(launchBlock(view({ accounts: [entry({}), codex] }), 'codex'))).toMatch(/not signed in/)
    expect(launchBlock(view({ accounts: [entry({ needsLogin: true }), { ...codex, status: signedIn(), needsLogin: false }] }), 'codex')).toBeUndefined()
    expect(say(launchBlock(view({}), 'codex'))).toMatch(/gone/)
  })
})

describe('parseCredentialTimes', () => {
  it('reads only the expiry moments of the claude.ai sign-in', () => {
    const text = JSON.stringify({
      claudeAiOauth: { accessToken: 'fake-access', refreshToken: 'fake-refresh', expiresAt: 1790586688467, refreshTokenExpiresAt: 1793080369467 },
      mcpOAuth: { example: { expiresAt: 1 } },
    })
    expect(parseCredentialTimes(text)).toEqual({ accessExpiresAt: 1790586688467, loginExpiresAt: 1793080369467, erased: false })
  })

  it('sees a sign-in the CLI erased after the server refused it', () => {
    const text = JSON.stringify({ claudeAiOauth: { accessToken: '', refreshToken: '', expiresAt: 0 } })
    expect(parseCredentialTimes(text)).toEqual({ accessExpiresAt: 0, loginExpiresAt: null, erased: true })
  })

  it('knows nothing from a missing or broken file', () => {
    const none = { accessExpiresAt: null, loginExpiresAt: null, erased: false }
    expect(parseCredentialTimes(undefined)).toEqual(none)
    expect(parseCredentialTimes('{')).toEqual(none)
    expect(parseCredentialTimes('{"mcpOAuth":{}}')).toEqual(none)
  })
})

describe('needsLogin', () => {
  const now = new Date('2026-09-28T10:00:00.000Z')
  const times = { accessExpiresAt: null, loginExpiresAt: Date.parse('2026-10-27T10:00:00.000Z'), erased: false }

  it('asks for a login when signed out, erased or run out', () => {
    expect(needsLogin({ ...signedIn(), loggedIn: false }, times, now)).toBe(true)
    expect(needsLogin(signedIn(), { ...times, erased: true }, now)).toBe(true)
    expect(needsLogin(signedIn(), { ...times, loginExpiresAt: Date.parse('2026-09-28T09:00:00.000Z') }, now)).toBe(true)
  })

  it('does not while the login lasts or nothing is known yet', () => {
    expect(needsLogin(signedIn(), times, now)).toBe(false)
    expect(needsLogin(null, { accessExpiresAt: null, loginExpiresAt: null, erased: false }, now)).toBe(false)
  })
})

describe('folderName', () => {
  it('names the folder after the part of the e-mail before @', () => {
    expect(folderName('John.Doe+claude@example.com', [])).toBe('john.doe-claude')
  })

  it('never takes a name in use or the name of the global account', () => {
    expect(folderName('john@example.com', ['john', 'john-2'])).toBe('john-3')
    expect(folderName('global@example.com', [])).toBe('global-2')
    expect(folderName(null, [])).toBe('account')
  })
})

describe('accountId', () => {
  it('ties the e-mail to its folder, so the same e-mail elsewhere is another account', () => {
    expect(accountId('work', 'jane@example.com')).toBe('work/jane@example.com')
  })

  it('uses the folder itself for an account without an email', () => {
    expect(accountId('machine', null)).toBe('machine')
    expect(accountId('other', null)).not.toBe(accountId('machine', null))
    expect(accountId('machine', 'john@example.com')).not.toBe(accountId('machine', null))
  })
})

describe('switchProblem', () => {
  it('lets an idle page switch to a signed-in account', () => {
    expect(switchProblem(view({}), 'work')).toBeUndefined()
  })

  it('refuses an unknown, active or unsigned account', () => {
    expect(say(switchProblem(view({}), 'nope'))).toMatch(/no account/)
    expect(say(switchProblem(view({}), 'global'))).toMatch(/already active/)
    const expired = view({ accounts: [entry({}), entry({ key: 'work', global: false, needsLogin: true })] })
    expect(say(switchProblem(expired, 'work'))).toMatch(/needs a login/)
  })

  it('is held neither by a running chain nor by busy sessions: a switch only picks the folder for new launches', () => {
    const busy = { chains: ['ABC'], sessions: [{ name: 'ABC-1', status: 'busy' as const, waitingFor: null }] }
    expect(switchProblem(view({ loginBlock: busy }), 'work')).toBeUndefined()
  })

  it('refuses an account whose folder waits to be removed', () => {
    const removing = view({ accounts: [entry({}), entry({ key: 'work', global: false, removing: true })] })
    expect(say(switchProblem(removing, 'work'))).toMatch(/removed/)
  })
})

describe('the Codex folders', () => {
  const codex = view({ accounts: [entry({}), entry({ key: 'codex', agent: 'codex' }), entry({ key: 'work', global: false, agent: 'codex' })] })

  it('takes the Even Keel role like a Claude folder', () => {
    expect(switchProblem(codex, 'codex')).toBeUndefined()
  })

  it('lets both an unused global registration and an added folder go', () => {
    expect(removeProblem(codex, 'codex')).toBeUndefined()
    expect(removeProblem(codex, 'work')).toBeUndefined()
  })
})

describe('takesShared', () => {
  const shared = (provider: string, account: string) => ({ project: null, provider, account })

  it('gives the first added Codex account the shared entry while that names a folder that was never there', () => {
    const homes = [{ key: 'global', agent: 'claude' }, { key: 'work', agent: 'codex' }]
    expect(takesShared([shared('claude', 'global'), shared('codex', 'codex')], homes, 'codex')).toBe(true)
  })

  it('leaves a shared entry alone while its folder is there', () => {
    const homes = [{ key: 'codex', agent: 'codex' }, { key: 'work', agent: 'codex' }]
    expect(takesShared([shared('codex', 'codex')], homes, 'codex')).toBe(false)
  })

  it("does not count a project's own entry or another agent's folder of the same key", () => {
    const homes = [{ key: 'codex', agent: 'claude' }, { key: 'work', agent: 'codex' }]
    expect(takesShared([{ project: 'abc', provider: 'codex', account: 'work' }, shared('codex', 'codex')], homes, 'codex')).toBe(true)
  })

  it('takes the entry when the shared pool has none for the agent', () => {
    expect(takesShared([], [{ key: 'work', agent: 'claude' }], 'claude')).toBe(true)
  })
})

describe('free Codex accounts', () => {
  const free = (email: string): AccountStatus => ({ ...signedIn(email), authMethod: 'chatgpt', subscriptionType: 'free' })
  const plus = (email: string): AccountStatus => ({ ...signedIn(email), authMethod: 'chatgpt', subscriptionType: 'plus' })
  const codex = (key: string, status: AccountStatus) => entry({ key, global: key === 'codex', agent: 'codex', status })

  it('lets one free account work and any number of paid ones', () => {
    const accounts = [entry({}), codex('codex', free('john@example.com')), codex('work', plus('jane@example.com')), codex('team', plus('ci@example.com'))]
    expect(extraFree(accounts)).toEqual([])
    expect(secondFreeProblem(accounts, 'codex', plus('new@example.com'))).toBeUndefined()
    expect(secondFreeProblem(accounts, 'claude', { ...signedIn('new@example.com'), subscriptionType: 'free' })).toBeUndefined()
  })

  it('refuses to add a second free account, naming the one already on the free plan', () => {
    const accounts = [entry({}), codex('codex', free('john@example.com'))]
    const refused = secondFreeProblem(accounts, 'codex', free('jane@example.com'))
    expect(refused?.code).toBe('account.secondFree')
    expect(say(refused)).toMatch(/sign-in was refused.*john@example\.com.*signed out and removed.*paid/)
    expect(secondFreeProblem([entry({})], 'codex', free('jane@example.com'))).toBeUndefined()
  })

  it('says a free sign-in into the account already here is that same account', () => {
    const accounts = [entry({}), codex('codex', free('john@example.com'))]
    const refused = secondFreeProblem(accounts, 'codex', free('John@Example.com'))
    expect(refused?.code).toBe('account.sameFree')
    expect(say(refused)).toMatch(/john@example\.com.*already here.*nothing was added/)
  })

  it('holds every free account past the first in the folders\' order: no launch, no Even Keel role', () => {
    const accounts = [entry({}), codex('codex', free('john@example.com')), codex('work', free('jane@example.com'))]
    expect(extraFree(accounts)).toEqual(['work'])
    const held = view({ accounts })
    expect(say(launchBlock(held, 'work'))).toMatch(/second free ChatGPT account next to john@example\.com/)
    expect(launchBlock(held, 'codex')).toBeUndefined()
    expect(say(switchProblem(held, 'work'))).toMatch(/second free/)
  })

  it('does not count a free account that is signed out', () => {
    expect(extraFree([codex('codex', { ...free('john@example.com'), loggedIn: false }), codex('work', free('jane@example.com'))])).toEqual([])
  })
})

describe('one free ChatGPT account across agents', () => {
  const free = (email: string | null): AccountStatus => ({ ...signedIn(email), authMethod: 'chatgpt', subscriptionType: 'free' })
  const codex = (key: string, email: string | null) => entry({ key, agent: 'codex', status: free(email) })
  const openCodeStatus = (email: string | null, plan: string | null = 'free'): AccountStatus => ({
    ...signedIn(email), authMethod: 'oauth', subscriptionType: 'openai', chatgptPlan: plan,
  })
  const openCode = (key: string, email: string | null) => entry({ key, agent: 'opencode', status: openCodeStatus(email) })

  it('refuses a second free OpenCode after Codex or OpenCode, and Codex after OpenCode', () => {
    const status = openCodeStatus('jane@example.com')
    expect(secondFreeProblem([codex('codex', 'john@example.com')], 'opencode', status)?.code).toBe('account.secondFree')
    expect(secondFreeProblem([openCode('oc', 'john@example.com')], 'opencode', status)?.code).toBe('account.secondFree')
    expect(secondFreeProblem([openCode('oc', 'john@example.com')], 'codex', free('jane@example.com'))?.code).toBe('account.secondFree')
  })

  it('allows the first free identity in both agents, case insensitively, but keeps same-agent duplicate refusal', () => {
    expect(secondFreeProblem([codex('codex', 'john@example.com')], 'opencode', openCodeStatus('John@Example.com'))).toBeUndefined()
    expect(secondFreeProblem([openCode('oc', 'john@example.com')], 'codex', free('John@Example.com'))).toBeUndefined()
    expect(secondFreeProblem([openCode('oc', 'john@example.com')], 'opencode', openCodeStatus('John@Example.com'))?.code).toBe('account.sameFree')
  })

  it('holds later identities in both agents, including their matching folders, in the given order', () => {
    const accounts = [openCode('oc', 'john@example.com'), codex('codex', 'John@Example.com'), openCode('other', 'jane@example.com'), codex('work', 'jane@example.com'), openCode('duplicate', 'john@example.com')]
    expect(extraFree(accounts)).toEqual(['other', 'work', 'duplicate'])
    expect(launchBlock(view({ accounts }), 'other')?.code).toBe('account.extraFree')
    expect(switchProblem(view({ accounts }), 'work')?.code).toBe('account.extraFree')
    expect(launchBlock(view({ accounts }), 'codex')).toBeUndefined()
    expect(extraFree(accounts.slice(2, 4))).toEqual([])
  })

  it('does not guess a missing identity or plan and excludes signed-out and paid accounts', () => {
    expect(secondFreeProblem([codex('codex', null)], 'opencode', openCodeStatus(null))?.code).toBe('account.secondFree')
    for (const plan of [null, 'plus', 'pro']) {
      expect(secondFreeProblem([codex('codex', 'john@example.com')], 'opencode', openCodeStatus('jane@example.com', plan))).toBeUndefined()
    }
    expect(extraFree([entry({ ...openCode('oc', 'john@example.com'), status: { ...openCodeStatus('john@example.com'), loggedIn: false } }), codex('codex', 'jane@example.com')])).toEqual([])
    expect(extraFree([entry({ ...openCode('oc', 'john@example.com'), status: openCodeStatus('john@example.com', 'plus') }), codex('codex', 'jane@example.com')])).toEqual([])
  })
})

describe('removeProblem', () => {
  it('lets an idle account folder go', () => {
    expect(removeProblem(view({}), 'work')).toBeUndefined()
  })

  it('lets a folder with unfinished sessions go once they are over', () => {
    expect(removeProblem(view({ accounts: [entry({}), entry({ key: 'work', global: false, sessions: ['ABC-1', 'ABC-2'] })] }), 'work')).toBeUndefined()
  })

  it('keeps the active account and a running sign-in, allowing an unused global registration to go', () => {
    expect(say(removeProblem(view({ active: 'work' }), 'work'))).toMatch(/active/)
    expect(removeProblem(view({ active: 'work' }), 'global')).toBeUndefined()
    const login = { agent: 'claude', target: 'work', startedAt: '2026-09-27T10:00:00Z', urls: [], deviceCode: null, output: '', error: null, codeSent: false }
    expect(say(removeProblem(view({ login }), 'work'))).toMatch(/sign-in/)
  })

  it('keeps a folder an app still uses', () => {
    const apps = [{ app: 'vscode' as const, account: 'work', dir: 'C:\\work', error: null, sessions: [] }]
    expect(say(removeProblem(view({ apps }), 'work'))).toMatch(/VS Code uses/)
  })

  it('keeps a folder a pool entry names, the shared pool or a project, naming its agent', () => {
    const codex = view({ accounts: [entry({}), entry({ key: 'work', agent: 'codex', global: false })], pool: [{ project: null, provider: 'codex', account: 'work' }] })
    expect(removeProblem(codex, 'work')).toEqual({ code: 'account.sharedPool', params: { agent: 'codex' } })
    expect(say(removeProblem(codex, 'work'))).toBe('the shared settings pick this account as their account on Codex; pick another one there first')
    const pool = [
      { project: 'ABC', provider: 'claude', account: 'work' },
      { project: 'XYZ', provider: 'codex', account: 'work' },
      { project: 'DEF', provider: 'claude', account: 'other' },
    ]
    expect(say(removeProblem(view({ pool }), 'work'))).toMatch(/projects ABC, XYZ pick this account as their account on Claude Code/)
    expect(removeProblem(view({ pool }), 'other-work')).toMatchObject({ code: 'account.unknown' })
  })

  it('lets go a folder only the built-in default of the shared pool names, unless a project runs on it', () => {
    const pool = [{ project: null, provider: 'claude', account: 'work', byDefault: true as const }]
    expect(removeProblem(view({ pool }), 'work')).toBeUndefined()
    const running = view({ pool, accounts: [entry({}), entry({ key: 'work', global: false, projects: ['ABC'] })] })
    expect(removeProblem(running, 'work')).toEqual({ code: 'account.projectPool', params: { agent: 'claude', projects: ['ABC'] } })
  })
})
