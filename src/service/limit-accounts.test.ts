import { describe, expect, it } from 'vitest'
import type { AccountEntry } from '../account/model.js'
import type { BriefAccount } from '../machine/account-here.js'
import type { MachineFacts } from '../machine/facts.js'
import { hubFolders, limitAccounts, limitGroups, type HubLimits } from './limit-accounts.js'

const entry = (key: string, patch: Partial<AccountEntry> = {}): AccountEntry =>
  ({ key, agent: 'claude', status: { loggedIn: true, email: null }, needsLogin: false, apiKey: false, ...patch }) as unknown as AccountEntry

const facts = (accounts: AccountEntry[], patch: Partial<MachineFacts> = {}): MachineFacts =>
  ({ panel: { accounts }, accountsRead: true, accountsHere: {}, identities: {}, ...patch }) as unknown as MachineFacts

const tie = (account: string) => ({ account, email: null, polls: true })
const HUB: Record<string, BriefAccount> = {
  global: { agent: 'claude', account: 'uuid-1', email: 'john@example.com' },
  work: { agent: 'claude', account: 'uuid-2', email: 'work@example.com' },
  codex: { agent: 'codex', email: 'john@example.com' },
}
const of = (machine: MachineFacts | undefined, hub = HUB) => limitAccounts(hub, [['laptop', machine]])

describe('limitAccounts', () => {
  it('links the folders the machine matched to the hub’s, whatever their names', () => {
    const found = of(facts([entry('global'), entry('second')], { accountsHere: { global: 'second', work: 'global' } }))
    expect(found).toEqual({ links: { 'second@laptop': 'global', 'global@laptop': 'work' }, apart: [], hub: ['global', 'work', 'codex'], groups: [] })
  })

  it('takes the hub’s folder of the same name when several are of the folder’s account', () => {
    expect(of(facts([entry('work')], { accountsHere: { global: 'work', work: 'work' } })).links).toEqual({ 'work@laptop': 'work' })
  })

  it('links one more folder of the same account, by the claude.ai account or else the e-mail', () => {
    const found = of(facts(
      [entry('global'), entry('token'), entry('codex-2', { agent: 'codex', status: { loggedIn: true, email: 'John@example.com' } as AccountEntry['status'] })],
      { accountsHere: { global: 'global' }, identities: { token: tie('uuid-1') } },
    ))
    expect(found.links).toEqual({ 'global@laptop': 'global', 'token@laptop': 'global', 'codex-2@laptop': 'codex' })
  })

  it('tells apart a folder of the same name signed in to another subscription', () => {
    // One e-mail in two claude.ai accounts is two subscriptions, and so is a key beside a sign-in of its e-mail.
    const other = entry('global', { status: { loggedIn: true, email: 'john@example.com' } as AccountEntry['status'] })
    const key = entry('codex', { agent: 'codex', apiKey: true, status: { loggedIn: true, email: 'john@example.com' } as AccountEntry['status'] })
    expect(of(facts([other, key], { identities: { global: tie('uuid-9') } }))).toMatchObject({ links: {}, apart: ['global@laptop', 'codex@laptop'] })
  })

  it('says nothing of a signed-out folder, nor of a machine whose accounts are not read', () => {
    const out = entry('global', { status: { loggedIn: false, email: null } as AccountEntry['status'] })
    expect(of(facts([out]))).toMatchObject({ links: {}, apart: [] })
    const read = [entry('global')]
    expect(of(undefined)).toMatchObject({ links: {}, apart: [] })
    expect(of(facts(read, { accountsRead: false, accountsHere: { global: 'global' } }))).toMatchObject({ links: {}, apart: [] })
    // A machine before it matched folders itself: a link by hand would look like none.
    expect(of(facts(read, { accountsHere: undefined }))).toMatchObject({ links: {}, apart: [] })
  })
})

describe('limitGroups', () => {
  it('puts a token folder with the folder its token is of, known by itself or not', () => {
    expect(limitGroups([{ key: 'global', limit: 'uuid-1' }, { key: 'token', sameAs: 'global' }, { key: 'work', limit: 'uuid-2' }])).toEqual([['global', 'token'], ['work']])
    expect(limitGroups([{ key: 'token', sameAs: 'global' }, { key: 'global' }])).toEqual([['global', 'token']])
  })

  it('puts together the folders of one pool or account, and leaves out one nothing is known of', () => {
    expect(limitGroups([{ key: 'codex', limit: 'chatgpt:1' }, { key: 'out' }, { key: 'open', limit: 'chatgpt:1' }, { key: 'other', limit: 'chatgpt:2' }])).toEqual([['codex', 'open'], ['other']])
  })
})

describe('hubFolders', () => {
  const folder = (key: string, agent = 'claude') => ({ key, agent })
  const folders = (homes: { key: string; agent: string }[], patch: Partial<HubLimits> = {}, hub = HUB) =>
    hubFolders(homes, hub, { sameAs: () => undefined, pool: () => undefined, byKey: () => false, longToken: () => false, needsLogin: () => false, ...patch })

  it('names a token folder’s limit by the folder it is of, a pool by its name, a Claude sign-in by its account', () => {
    const found = folders([folder('global'), folder('token'), folder('codex', 'codex')], {
      sameAs: (key) => (key === 'token' ? 'global' : undefined),
      longToken: (key) => key === 'token',
      pool: (key) => (key === 'codex' ? 'chatgpt:1' : undefined),
    })
    expect(found).toEqual([{ key: 'global', limit: 'account:uuid-1' }, { key: 'token', sameAs: 'global' }, { key: 'codex', limit: 'pool:chatgpt:1' }])
  })

  it('keeps by itself a folder on a key and a token nobody said the account of', () => {
    const found = folders([folder('global'), folder('token')], { byKey: (key) => key === 'global', longToken: (key) => key === 'token' })
    expect(found).toEqual([{ key: 'global', limit: 'folder:global' }, { key: 'token', limit: 'folder:token' }])
  })

  it('says nothing of a signed-out folder, nor of a pool not read yet', () => {
    expect(folders([folder('global'), folder('codex', 'codex')], { needsLogin: (key) => key === 'global' })).toEqual([{ key: 'global' }, { key: 'codex' }])
  })
})
