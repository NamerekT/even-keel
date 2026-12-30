import { describe, expect, it } from 'vitest'
import type { AccountEntry, AccountView } from '../../src/account/model.js'
import { AGENT_NAMES } from '../../src/account/name.js'
import { accountEn } from './i18n/account-en.js'
import { accountRu } from './i18n/account-ru.js'
import { accountName, accountOf, folderAccount, folderLabel, sameAccountAs, shortAccountName, tallyPlace } from './accountName.js'
import { machineAccountView } from './machineAccountView.js'
import type { MachineCard, MachineCardAccount } from '../../src/state.js'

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

  it('is cut to the local part of an e-mail where the page is short of room, a given name stays whole', () => {
    expect(shortAccountName(entry('global', 'claude', 'john.doe@example.com'))).toBe('john.doe')
    expect(shortAccountName(entry('work', 'claude', 'jane.roe@example.com', { name: 'me@work' }))).toBe('me@work')
    expect(shortAccountName(entry('global', 'claude', null))).toBe('Claude Code')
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

describe("a long token's folder with no name of its own (BTN-2707)", () => {
  const token = (key: string, longToken: object, extra: Partial<AccountEntry> = {}) =>
    entry(key, 'claude', null, { longToken: { until: null, ...longToken }, ...extra })

  it('reads as the account it was said to be of, the given name of its full sign-in first', () => {
    const accounts = [entry('global', 'claude', 'john.doe@example.com', { name: 'Work' }), token('token', { sameAs: 'global' })]
    expect(accountName(accounts[1]!, accounts)).toBe('Work')
    expect(shortAccountName(accounts[1]!, accounts)).toBe('Work')
  })

  it('reads as the e-mail of an account with no given name, cut as that account is', () => {
    const accounts = [entry('global', 'claude', 'john.doe@example.com'), token('token', { sameAs: 'global' })]
    expect(accountName(accounts[1]!, accounts)).toBe('john.doe@example.com')
    expect(shortAccountName(accounts[1]!, accounts)).toBe('john.doe')
  })

  it('keeps the name the user gave it', () => {
    const accounts = [entry('global', 'claude', 'john.doe@example.com', { name: 'Work' }), token('token', { sameAs: 'global' }, { name: 'Night' })]
    expect(accountName(accounts[1]!, accounts)).toBe('Night')
  })

  it('follows the account the token says, not another one now signed in to the folder picked', () => {
    const accounts = [
      entry('global', 'claude', 'jane.roe@example.com', { name: 'Personal' }),
      entry('work', 'claude', 'john.doe@example.com', { name: 'Work' }),
      token('token', { sameAs: 'global', account: { account: 'uuid-john', email: 'john.doe@example.com' } }),
    ]
    expect(accountName(accounts[2]!, accounts)).toBe('Work')
    expect(accountName(accounts[2]!, [accounts[0]!, accounts[2]!])).toBe('john.doe@example.com')
  })

  it('stays nameless while nobody is known, and only such folders are numbered', () => {
    const accounts = [entry('global', 'claude', 'john.doe@example.com'), token('a-token', { sameAs: 'global' }), token('token', {})]
    expect(accountName(accounts[2]!, accounts)).toBe('Claude Code')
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

describe('folderLabel and accountOf', () => {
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

describe("a machine's folder in a session and on the machine's accounts page (BTN-2570)", () => {
  const hub: AccountView = {
    active: 'work', login: null, loginBlock: null, apps: [], pool: [], missing: [],
    accounts: [entry('work', 'claude', 'jane.roe@example.com', { name: 'Work' }), entry('spare', 'claude', 'john.doe@example.com')],
  }
  const there = (key: string, extra: Partial<MachineCardAccount> = {}): MachineCardAccount => ({ key, agent: 'claude', email: null, signedIn: true, name: null, limits: null, ...extra })
  const folders = [
    there('linked', { longToken: true, linked: 'work', hubKeys: ['spare'] }),
    there('run', { longToken: true, hubKeys: ['spare'] }),
    there('mail', { email: 'jane.roe@example.com' }),
    there('named', { longToken: true, name: 'Desk' }),
    there('unknown', { longToken: true }),
    there('second', { longToken: true }),
    there('gone', { signedIn: false }),
  ]
  const state = { account: hub, ownMachine: 'hub', machineNames: { hub: 'Example hub', desk: 'Example desktop' }, machineSignIns: [{ machine: 'desk', name: 'Example desktop', online: true, login: null, missing: [], accounts: folders }] }
  const named = (key: string) => folderAccount(state, { account: key, machine: 'desk' })

  it("names every folder as the machine's page does", () => {
    const card = { id: 'desk', name: 'Example desktop', accounts: folders, active: null } as unknown as MachineCard
    const page = machineAccountView(hub, card, state.machineSignIns[0]!).view.accounts
    for (const folder of folders) {
      const listed = page.find((each) => each.key === `claude:${folder.key}`)!
      expect([folder.key, named(folder.key).name]).toEqual([folder.key, accountName(listed, page)])
    }
  })

  it('takes the link by hand, then the account the machine runs there, then the e-mail', () => {
    expect(['linked', 'run', 'mail', 'named'].map((key) => [named(key).name, named(key).entry?.key])).toEqual([
      ['Work', 'work'], ['john.doe@example.com', 'spare'], ['Work', 'work'], ['Desk', undefined],
    ])
    expect(named('gone').name).toBe('gone')
    expect([named('unknown').name, named('second').name]).toEqual(['Claude Code 2', 'Claude Code'])
  })

  it('finds the folder of a Tally account of a machine, `<key>@<machine id>` (BTN-1280)', () => {
    expect(tallyPlace(state, 'john.doe@example.com@desk')).toEqual({ account: 'john.doe@example.com', machine: 'desk' })
    expect(tallyPlace(state, 'john.doe@example.com')).toBeUndefined()
    expect(tallyPlace(state, 'work')).toBeUndefined()
  })
})

describe('the server names agents as the page does', () => {
  it('AGENT_NAMES matches account.agents in every language, so a notification names an account as the page labels it', () => {
    expect(AGENT_NAMES).toEqual(accountEn.agents)
    expect(AGENT_NAMES).toEqual(accountRu.agents)
  })
})
