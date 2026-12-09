import { describe, expect, it } from 'vitest'
import type { AccountEntry, AccountView } from '../../src/account/model.js'
import { AGENT_NAMES } from '../../src/account/name.js'
import { accountEn } from './i18n/account-en.js'
import { accountRu } from './i18n/account-ru.js'
import { accountName, accountOf, folderLabel, sameAccountAs } from './accountName.js'
import { accountOptions } from './pages/settingsRun.js'

const entry = (key: string, agent: string, email: string | null, extra: Partial<AccountEntry> = {}): AccountEntry => ({
  key,
  name: null,
  global: key === 'global' || key === 'codex',
  agent,
  status: { loggedIn: true, authMethod: null, email, orgName: null, subscriptionType: null },
  error: null,
  loginExpiresAt: null,
  needsLogin: false,
  sessions: [],
  projects: [],
  removing: false,
  configPending: false,
  apiKey: false,
  limits: null,
  usage: { state: 'ok', reason: null, since: null },
  ...extra,
})

describe('accountName', () => {
  it('takes the name the user gave, then the e-mail', () => {
    expect(accountName(entry('work', 'claude', 'jane.roe@example.com', { name: 'Work' }))).toBe('Work')
    expect(accountName(entry('global', 'claude', 'john.doe@example.com'))).toBe('john.doe@example.com')
    expect(accountName(entry('codex', 'codex', 'john.doe@example.com'))).toBe('john.doe@example.com')
  })

  it('names a folder without an e-mail after its provider, never by its key', () => {
    expect(accountName(entry('global', 'claude', null))).toBe('Claude Code')
    expect(accountName(entry('copilot', 'copilot', null))).toBe('GitHub Copilot')
    expect(accountName(entry('global', 'claude', null, { status: null }))).toBe('Claude Code')
  })

  it('names a signed-out folder by the e-mail it was last signed in as, else by the folder (BTN-528)', () => {
    const out = { loggedIn: false, authMethod: null, email: null, orgName: null, subscriptionType: null }
    expect(accountName(entry('john.doe', 'claude', null, { status: out, needsLogin: true, lastEmail: 'john.doe@example.com' }))).toBe('john.doe@example.com')
    expect(accountName(entry('john.doe', 'claude', null, { status: out, needsLogin: true }))).toBe('john.doe')
    expect(accountName(entry('global', 'claude', null, { status: out, needsLogin: true }))).toBe('~/.claude')
    expect(accountName(entry('codex', 'codex', null, { status: out, needsLogin: true }))).toBe('~/.codex')
  })

  it('does not take the folder key an API account stands in an e-mail with', () => {
    expect(accountName(entry('api', 'claude', 'api', { apiKey: true }))).toBe('Claude Code')
  })

  it('says whether an OpenCode folder is signed in to providers or runs the free models', () => {
    const signed = entry('opencode', 'opencode', null, { status: { loggedIn: true, authMethod: 'oauth', email: null, orgName: null, subscriptionType: 'openai' } })
    const free = entry('opencode', 'opencode', null, { status: { loggedIn: true, authMethod: 'none', email: null, orgName: null, subscriptionType: null } })
    expect(accountName(signed)).toBe('OpenCode')
    expect(accountName(free)).toBe('OpenCode Zen')
    expect(accountName({ ...free, status: null })).toBe('OpenCode')
  })

  it('numbers the folders that would read the same, by their keys', () => {
    const first = entry('opencode', 'opencode', null)
    const second = entry('opencode-2', 'opencode', null)
    const named = entry('opencode-3', 'opencode', null, { name: 'Spare' })
    const accounts = [second, named, first, entry('global', 'claude', null)]
    expect(accountName(first, accounts)).toBe('OpenCode Zen')
    expect(accountName(second, accounts)).toBe('OpenCode Zen 2')
    expect(accountName(accounts[3]!, accounts)).toBe('Claude Code')
  })

  it('names an agent the page does not know by its registry name', () => {
    expect(accountName(entry('gemini', 'gemini', null))).toBe('gemini')
  })
})

describe('sameAccountAs (BTN-528)', () => {
  it('points the folder that is not named after the account at the one that holds it rightly', () => {
    const global = entry('global', 'claude', 'john.doe@example.com')
    const stray = entry('jane.roe', 'claude', 'John.Doe@example.com')
    const own = entry('john.doe', 'claude', 'john.doe@example.com')
    expect(sameAccountAs(stray, [global, stray])).toBe(global)
    expect(sameAccountAs(global, [global, stray])).toBeNull()
    expect(sameAccountAs(global, [stray, own, global])).toBe(own)
    expect(sameAccountAs(own, [stray, own, global])).toBeNull()
  })

  it('takes the first in the list when no folder is named after the account', () => {
    const first = entry('work', 'claude', 'john.doe@example.com')
    const second = entry('spare', 'claude', 'john.doe@example.com')
    expect(sameAccountAs(second, [first, second])).toBe(first)
    expect(sameAccountAs(first, [first, second])).toBeNull()
  })

  it('leaves alone other agents, API keys, signed-out folders and folders without an e-mail', () => {
    const global = entry('global', 'claude', 'john.doe@example.com')
    expect(sameAccountAs(entry('codex', 'codex', 'john.doe@example.com'), [global, entry('codex', 'codex', 'john.doe@example.com')])).toBeNull()
    const out = entry('spare', 'claude', 'john.doe@example.com', { needsLogin: true })
    expect(sameAccountAs(out, [global, out])).toBeNull()
    const key = entry('api', 'claude', 'api', { apiKey: true })
    expect(sameAccountAs(key, [entry('api-2', 'claude', 'api', { apiKey: true }), key])).toBeNull()
    expect(sameAccountAs(entry('opencode-2', 'opencode', null), [entry('opencode', 'opencode', null)])).toBeNull()
  })
})

describe('folderLabel and accountOptions', () => {
  it('keeps a Copilot Free folder visible with a reason it cannot be selected, a paid one selectable (BTN-574)', () => {
    const only = entry('opencode', 'opencode', null)
    only.status!.subscriptionType = 'github-copilot'
    only.limits = { fiveHour: null, sevenDay: null, updatedAt: '2026-11-20T00:00:00.000Z', source: 'api', freePlan: true }
    const listed = { active: only.key, accounts: [only], login: null, loginBlock: null, apps: [], pool: [], missing: [] }
    expect(accountOptions(listed, 'opencode', only.key)[0]).toMatchObject({ value: only.key, unavailable: expect.stringContaining('Copilot Free') })
    only.limits = { fiveHour: null, sevenDay: null, updatedAt: '2026-11-20T00:00:00.000Z', source: 'api' }
    expect(accountOptions(listed, 'opencode', only.key)[0]?.unavailable).toBeUndefined()
    only.limits.freePlan = true
    only.status!.subscriptionType = 'github-copilot, openai'
    expect(accountOptions(listed, 'opencode', only.key)[0]?.unavailable).toBeUndefined()
  })
  const accounts = [entry('global', 'claude', 'john.doe@example.com'), entry('opencode', 'opencode', null), entry('opencode-2', 'opencode', null)]
  const view: AccountView = { active: 'global', accounts, login: null, loginBlock: null, apps: [], pool: [], missing: [] }

  it('give a folder the name the page shows, and a key no longer listed as it is', () => {
    expect(folderLabel(view, 'opencode-2')).toBe('OpenCode Zen 2')
    expect(folderLabel(view, 'gone')).toBe('gone')
    expect(folderLabel(undefined, 'global')).toBe('global')
  })

  it('find the account a session names by its folder key or its e-mail (BTN-581)', () => {
    const named = { ...view, accounts: [...accounts, entry('work', 'claude', 'jane.roe@example.com', { name: 'Work' })] }
    expect(accountOf(named, 'work')?.key).toBe('work')
    expect(accountOf(named, 'jane.roe@example.com')?.key).toBe('work')
    expect(accountOf(named, 'gone@example.com')).toBeUndefined()
    expect(accountOf(undefined, 'work')).toBeUndefined()
  })

  it('offer the provider\'s folders by that name', () => {
    expect(accountOptions(view, 'opencode', 'opencode')).toEqual([
      { value: 'opencode', label: 'OpenCode Zen' },
      { value: 'opencode-2', label: 'OpenCode Zen 2' },
    ])
    expect(accountOptions(view, 'claude', 'gone')).toEqual([
      { value: 'global', label: 'john.doe@example.com' },
      { value: 'gone', label: 'gone' },
    ])
  })
})

describe('accountOf with a session agent', () => {
  const email = 'john.doe@example.com'
  const claude = entry('global', 'claude', email, { name: 'Claude account' })
  const codex = entry('codex', 'codex', email, { name: 'OpenAI account' })
  const view: AccountView = { active: 'global', accounts: [claude, codex], login: null, loginBlock: null, apps: [], pool: [], missing: [] }

  it('selects the account of the session agent when e-mails match', () => {
    expect(accountOf(view, email, 'codex')).toBe(codex)
    expect(accountOf({ ...view, accounts: [codex, claude] }, email, 'claude')).toBe(claude)
  })

  it('does not borrow another agent\'s account when its own is missing', () => {
    expect(accountOf(view, email, 'copilot')).toBeUndefined()
    expect(accountOf({ ...view, accounts: [{ ...codex, status: null }] }, email, 'codex')).toBeUndefined()
    expect(accountOf(undefined, email, 'codex')).toBeUndefined()
  })

  it('preserves folder priority and the lookup for records without an agent', () => {
    expect(accountOf(view, 'global', 'codex')).toBe(claude)
    expect(accountOf(view, email)).toBe(claude)
    expect(accountOf(view, email, undefined)).toBe(claude)
    expect(accountOf({ ...view, accounts: [codex, { ...codex, key: 'spare' }] }, email, 'codex')).toBe(codex)
  })
})

describe('the server names agents as the page does', () => {
  it('AGENT_NAMES matches account.agents in every language, so a notification names an account as the page labels it', () => {
    expect(AGENT_NAMES).toEqual(accountEn.agents)
    expect(AGENT_NAMES).toEqual(accountRu.agents)
  })
})
