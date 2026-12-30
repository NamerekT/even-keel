import { describe, expect, it } from 'vitest'
import type { AccountEntry, AccountLogin } from '../../src/account/model.js'
import { NO_SIGN_IN, SIGN_INS } from '../../src/agent/providers.js'
import { notice } from '../../src/notice/notice.js'
import { addDepth, cliShown, dirty, freshKeys, intoFolder, legacyAdd, loginRow, onToken, pastedCodeProblem, accountRefused, sameChoices, signsOf, tokenBody, tokenHere, WAYS } from './accountAdd.js'
import { PROVIDERS } from './accounts.js'

const search = (text: string) => new URLSearchParams(text)

describe('WAYS', () => {
  it('offers every sign-in method of the service and nothing else', () => {
    for (const provider of PROVIDERS) {
      const methods = WAYS[provider].flatMap((way) => (way.method === undefined ? [] : [way.method]))
      expect(methods).toEqual(SIGN_INS[provider] === undefined ? [] : [...SIGN_INS[provider]])
    }
  })

  it('adds a folder at once only for the ways that need no sign-in', () => {
    const instant = PROVIDERS.flatMap((provider) => WAYS[provider].filter((way) => way.kind === 'instant').map((way) => `${provider}:${way.id}`))
    expect(instant).toEqual(['opencode:free', 'copilot:machine'])
    for (const provider of PROVIDERS) for (const way of WAYS[provider]) expect(way.kind === 'instant').toBe(way.method === NO_SIGN_IN)
  })

  it('has a key way for every provider and no Agent SDK', () => {
    for (const provider of PROVIDERS) expect(WAYS[provider].filter((way) => way.kind === 'key')).toHaveLength(provider === 'opencode' ? 2 : 1)
    expect(WAYS.opencode.filter(way => way.kind === 'key').map(way => way.id)).toEqual(['go', 'apiKey'])
    expect(PROVIDERS.flatMap((provider) => WAYS[provider].map((way) => way.id))).not.toContain('sdk')
  })
})

describe('legacyAdd', () => {
  it('sends the old add page to the accounts list with the window open', () => {
    expect(legacyAdd(search(''))).toBe('/accounts?signAgent=')
    expect(legacyAdd(search('provider=codex&back=%2Fsetup%3Fstep%3Dagent'))).toBe('/accounts?signAgent=codex&signOn=hub')
  })

  it("takes its connection as the provider's way", () => {
    expect(legacyAdd(search('provider=claude&connection=apiKey'))).toBe('/accounts?signAgent=claude&signOn=hub&signWay=apiKey')
    expect(legacyAdd(search('provider=copilot&connection=apiKey'))).toBe('/accounts?signAgent=copilot&signOn=hub&signWay=token')
    expect(legacyAdd(search('provider=opencode&connection=cli'))).toBe('/accounts?signAgent=opencode&signOn=hub')
    expect(legacyAdd(search('provider=opencode&connection=apiKey'))).toBe('/accounts?signAgent=opencode&signOn=hub&signWay=apiKey')
    expect(legacyAdd(search('provider=gemini&connection=apiKey'))).toBe('/accounts?signAgent=')
  })
})

describe('dirty', () => {
  it('is what a person typed: a name or a key, not a picked way', () => {
    expect(dirty({})).toBe(false)
    expect(dirty({ claude: { name: ' ', key: '', way: 'apiKey' } })).toBe(false)
    expect(dirty({ claude: { name: '', key: '', way: 'apiKey' }, codex: { name: '', key: 'sk-x', way: 'apiKey' } })).toBe(true)
    expect(dirty({ copilot: { name: 'work', key: '', way: 'token' } })).toBe(true)
    expect(dirty({ claude: { name: '', key: '', way: 'subscription', sign: 'token', sameAs: 'main' } })).toBe(false)
    expect(dirty({ claude: { name: '', key: '', way: 'subscription', sign: 'token', token: 'sk-ant-oat01-x' } })).toBe(true)
  })
})

describe('the long token of a Claude subscription (BTN-1005)', () => {
  const subscription = WAYS.claude[0]!
  const draft = { name: '', key: '', way: 'subscription' }
  const folder = (key: string, patch: Partial<AccountEntry> = {}) => ({ key, agent: 'claude', apiKey: false, needsLogin: false, ...patch }) as AccountEntry

  it('is offered for a Claude subscription only, the full sign-in being the default', () => {
    expect(signsOf('claude', subscription)).toBe(true)
    expect(signsOf('claude', WAYS.claude[1]!)).toBe(false)
    expect(signsOf('codex', WAYS.codex[0]!)).toBe(false)
    expect(onToken('claude', subscription, draft)).toBe(false)
    expect(onToken('claude', subscription, { ...draft, sign: 'full' })).toBe(false)
    expect(onToken('claude', subscription, { ...draft, sign: 'token' })).toBe(true)
    expect(onToken('claude', WAYS.claude[1]!, { ...draft, sign: 'token' })).toBe(false)
  })

  it('can be said to be of a Claude folder with a full sign-in, a signed-out one too', () => {
    const accounts = [
      folder('main'),
      folder('out', { needsLogin: true }),
      folder('api', { apiKey: true }),
      folder('cloud', { cloud: { cloud: 'bedrock' } as never }),
      folder('spare', { longToken: { until: null } }),
      folder('codex', { agent: 'codex' }),
    ]
    expect(sameChoices(accounts).map((entry) => entry.key)).toEqual(['main', 'out'])
  })

  it('goes into the folder picked, the shared one aside: that one takes no token', () => {
    const choices = [folder('main'), folder('global', { global: true })]
    expect(intoFolder({ ...draft, sameAs: 'main' }, choices)?.key).toBe('main')
    expect(intoFolder({ ...draft, sameAs: 'global' }, choices)).toBeUndefined()
    expect(intoFolder({ ...draft, sameAs: 'gone' }, choices)).toBeUndefined()
    expect(intoFolder(draft, choices)).toBeUndefined()
  })

  it('sends the name, the token and the folder picked, while that folder is still there', () => {
    const typed = { ...draft, name: 'Spare', token: 'sk-ant-oat01-x', sameAs: 'main' }
    expect(tokenBody(typed, [folder('main')])).toEqual({ name: 'Spare', token: 'sk-ant-oat01-x', sameAs: 'main' })
    expect(tokenBody(typed, [])).toEqual({ name: 'Spare', token: 'sk-ant-oat01-x' })
    expect(tokenBody(draft, [folder('main')])).toEqual({ name: '', token: '' })
  })
})

const login = (patch: Partial<AccountLogin> = {}): AccountLogin => ({
  agent: 'claude',
  target: null,
  startedAt: '2026-10-24T10:00:00.000Z',
  urls: ['https://claude.example.com/oauth'],
  deviceCode: null,
  output: '',
  error: null,
  codeSent: false,
  ...patch,
})

describe('loginRow', () => {
  it('waits on the link until it comes and is opened', () => {
    expect(loginRow(login({ urls: [] }), { opened: true, coding: false })).toBe('open')
    expect(loginRow(login(), { opened: false, coding: false })).toBe('open')
  })

  it('goes on to the sign-in once the link is opened, then to the code', () => {
    expect(loginRow(login(), { opened: true, coding: false })).toBe('signIn')
    expect(loginRow(login(), { opened: true, coding: true })).toBe('code')
    expect(loginRow(login({ codeSent: true }), { opened: true, coding: false })).toBe('code')
  })

  it('takes the code as the step when it was copied before the link was opened', () => {
    expect(loginRow(login({ agent: 'codex', deviceCode: 'ABCD-1234' }), { opened: false, coding: true })).toBe('code')
  })

  it('takes the link of this computer alone as the link (BTN-1292)', () => {
    expect(loginRow(login({ urls: [], localUrl: 'https://claude.example.com/oauth/authorize?local' }), { opened: true, coding: false })).toBe('signIn')
  })
})

// Each shape as `claude` 2.1.358 takes it: it exits on the ones it sends on, and asks again on the others (BTN-2706).
describe('pastedCodeProblem', () => {
  it.each(['abc_DEF-123#xyz_789', '  abc#xyz  ', 'abc # xyz', 'abc#def#ghi', 'Code: abc#xyz'])('sends %o to the CLI', (pasted) => {
    expect(pastedCodeProblem(pasted)).toBeNull()
  })

  it.each(['abcDEF123', 'abc#', '#xyz', 'ABCD-EFGH', 'code=abc&state=xyz', 'localhost:5555/callback?code=abc'])('finds %o incomplete', (pasted) => {
    expect(pastedCodeProblem(pasted)).toBe('incomplete')
  })

  it.each(['http://localhost:5555/callback?code=abc&state=xyz', ' HTTP://127.0.0.1:5555/callback', 'http://[::1]:5555/callback'])('knows %o for this computer\'s address', (pasted) => {
    expect(pastedCodeProblem(pasted)).toBe('localAddress')
  })

  it.each(['https://claude.example.com/oauth/authorize?code=true', 'https://platform.example.com/oauth/code/callback#abc', 'https://localhost.example.com/callback'])('knows %o for a web address', (pasted) => {
    expect(pastedCodeProblem(pasted)).toBe('address')
  })

  it.each(['123456', '123 456', '12345678'])('knows %o for a verification code', (pasted) => {
    expect(pastedCodeProblem(pasted)).toBe('verification')
  })
})

describe('freshKeys', () => {
  it('is the accounts that came since the mark, none without one', () => {
    expect(freshKeys(new Set(['work', 'home']), ['work', 'home', 'richard.roe'])).toEqual(['richard.roe'])
    expect(freshKeys(new Set(['work']), ['work'])).toEqual([])
    expect(freshKeys(null, ['work'])).toEqual([])
  })
})

describe('addDepth', () => {
  it('counts the entries the dialog pushed, none for an address opened as it is', () => {
    expect(addDepth({ adding: 2 })).toBe(2)
    expect(addDepth(null)).toBe(0)
    expect(addDepth({ adding: 'x' })).toBe(0)
    expect(addDepth({ adding: -1 })).toBe(0)
  })
})

describe('accountRefused', () => {
  it('tells a sign-in refused for its account after the CLI signed in from a failed one', () => {
    expect(accountRefused(login({ agent: 'codex', error: notice('account.secondFree', { account: 'john@example.com' }) }))).toBe(true)
    expect(accountRefused(login({ agent: 'codex', error: notice('account.sameFree', { account: 'john@example.com' }) }))).toBe(true)
    expect(accountRefused(login({ error: notice('account.alreadyAdded', { account: 'john@example.com' }) }))).toBe(true)
    expect(accountRefused(login({ error: notice('account.tokenOtherAccount', { expected: 'john' }) }))).toBe(true)
    expect(accountRefused(login({ error: notice('account.tokenAccountHere', { account: 'john@example.com', folder: 'john' }) }))).toBe(true)
    expect(accountRefused(login({ error: notice('login.timeout', { minutes: 5 }) }))).toBe(false)
    expect(accountRefused(login())).toBe(false)
  })
})

describe('tokenHere', () => {
  it("names the folder a refused long token can be kept in, and nothing for another refusal", () => {
    const here = { account: 'john@example.com', folder: 'john' }
    expect(tokenHere(notice('account.tokenAccountHere', here))).toEqual(here)
    expect(tokenHere(notice('account.alreadyAdded', { account: 'john@example.com' }))).toBeNull()
    expect(tokenHere(null)).toBeNull()
  })
})

describe('cliShown', () => {
  const found = { key: 'global-claude', status: { loggedIn: true, authMethod: 'claude.ai', email: 'john@example.com', orgName: null, subscriptionType: 'pro' } }
  const check = { agent: 'claude', account: found }

  it('offers the sign-in the check found once the check is back', () => {
    expect(cliShown(null, check, 'claude', false, true)).toBe(found)
    expect(cliShown(null, check, 'claude', false, false)).toBeNull()
    expect(cliShown(null, { agent: 'claude', account: null }, 'claude', false, true)).toBeNull()
    expect(cliShown(null, check, 'codex', false, true)).toBeNull()
    expect(cliShown(null, check, 'claude', true, true)).toBeNull()
  })

  it('keeps the taken sign-in on screen after the service clears its check, so the way pick never shows (BTN-1940)', () => {
    const held = { agent: 'claude', account: found }
    // `account/global` clears `globalCheck` and pushes the state before the command answers.
    expect(cliShown(held, undefined, 'claude', false, true)).toBe(found)
    // A refusal answers over the same screen: the error stands under the sign-in it was about.
    expect(cliShown(held, { agent: 'claude', account: null }, 'claude', false, true)).toBe(found)
  })

  it('drops the taken sign-in on another provider or another way', () => {
    const held = { agent: 'claude', account: found }
    expect(cliShown(held, undefined, 'codex', false, true)).toBeNull()
    expect(cliShown(held, undefined, 'claude', true, true)).toBeNull()
    expect(cliShown(held, undefined, null, false, true)).toBeNull()
  })
})
