import { describe, expect, it } from 'vitest'
import type { AccountEntry } from '../account/model.js'
import type { BriefAccount } from '../machine/account-here.js'
import type { MachineFacts } from '../machine/facts.js'
import { limitAccounts } from './limit-accounts.js'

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
    expect(found).toEqual({ links: { 'second@laptop': 'global', 'global@laptop': 'work' }, apart: [], hub: ['global', 'work', 'codex'] })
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
