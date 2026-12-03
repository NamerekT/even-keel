import { describe, expect, it } from 'vitest'
import type { AccountHome } from '../account/homes.js'
import { keyPrint } from '../account/key-print.js'
import { AccountIdentities } from '../limits/identity.js'
import { foldersHere, type FoldersHereContext } from './folders-here.js'

const TOKEN = 'github_pat_0000fake0example'

const contextOf = (homes: AccountHome[], keys: Record<string, string> = {}): FoldersHereContext => ({
  homes: { list: () => homes, configFile: (home) => `${home.dir}/.claude.json`, apiKeyOf: (home) => keys[home.key] ?? null },
  account: { shownEmailOf: (key) => (key === 'cx' ? 'john@example.com' : null), longToken: () => undefined },
})

describe('the account folders here (BTN-1311)', () => {
  it('reads each folder\'s e-mail without building the accounts\' view (BTN-1317)', () => {
    const homes = [{ key: 'main', agent: 'claude', dir: '/main' }, { key: 'cx', agent: 'codex', dir: '/cx' }] as AccountHome[]
    const identities = new AccountIdentities({ read: () => JSON.stringify({ oauthAccount: { accountUuid: 'u-1', emailAddress: 'jane@example.com' } }) })
    expect(foldersHere(contextOf(homes), identities)).toEqual([
      { key: 'main', agent: 'claude', email: 'jane@example.com', signed: 'u-1' },
      { key: 'cx', agent: 'codex', email: 'john@example.com' },
    ])
  })

  it("prints a folder's key on the salt given, never the CLI's own folder's, and none with no salt (EKR-159)", () => {
    const homes = [
      { key: 'copilot', agent: 'copilot', dir: '/copilot' },
      { key: 'global', agent: 'copilot', dir: '/global', global: true },
    ] as AccountHome[]
    const ctx = contextOf(homes, { copilot: TOKEN, global: TOKEN })
    expect(foldersHere(ctx, new AccountIdentities(), 'salt-1')).toEqual([
      { key: 'copilot', agent: 'copilot', email: null, keyPrint: keyPrint('salt-1', TOKEN) },
      { key: 'global', agent: 'copilot', email: null },
    ])
    expect(foldersHere(ctx, new AccountIdentities())[0]).not.toHaveProperty('keyPrint')
  })
})
