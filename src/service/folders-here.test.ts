import { describe, expect, it, vi } from 'vitest'
import type { AccountHome } from '../account/homes.js'
import type { CloudMark } from '../account/cloud-account.js'
import { keyPrint } from '../account/key-print.js'
import { AccountIdentities } from '../limits/identity.js'
import { foldersHere, keptFoldersHere, type FoldersHereContext } from './folders-here.js'

const TOKEN = 'github_pat_0000fake0example'

/** `signedOut` — an OpenCode folder of no credential at all; `mark` — a Claude folder on a cloud. */
type AccountHomeMock = AccountHome & { signedOut?: boolean; mark?: CloudMark }

const contextOf = (homes: AccountHomeMock[], keys: Record<string, string> = {}, accounts: Record<string, string> = {}): FoldersHereContext => ({
  homes: {
    list: () => homes,
    configFile: (home) => `${home.dir}/.claude.json`,
    apiKeyOf: (home) => keys[home.key] ?? null,
    free: (home) => (home as AccountHomeMock).signedOut === true,
    cloudMarkOf: (home) => (home as AccountHomeMock).mark ?? null,
  },
  account: {
    shownEmailOf: (key) => (key === 'cx' ? 'john@example.com' : null),
    longToken: () => undefined,
    accountOf: (key) => accounts[key],
    signInBroken: (key) => key === 'dead',
    worksIn: () => undefined,
  },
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

  it('marks a folder whose sign-in does not work (EKR-267)', () => {
    const homes = [{ key: 'dead', agent: 'claude', dir: '/dead' }, { key: 'cx', agent: 'codex', dir: '/cx' }] as AccountHome[]
    const found = foldersHere(contextOf(homes), new AccountIdentities({ read: () => '{}' }))
    expect(found.map((folder) => folder.broken)).toEqual([true, undefined])
  })

  it("prints a folder's key on the salt given,never the CLI's own folder's, and none with no salt (EKR-159)", () => {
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

  it('marks an OpenCode folder of no credential at all as free (EKR-170)', () => {
    const homes = [
      { key: 'zen', agent: 'opencode', dir: '/zen', signedOut: true },
      { key: 'oauth', agent: 'opencode', dir: '/oauth' },
    ] as AccountHomeMock[]
    expect(foldersHere(contextOf(homes), new AccountIdentities())).toEqual([
      { key: 'zen', agent: 'opencode', email: null, free: true },
      { key: 'oauth', agent: 'opencode', email: null },
    ])
  })

  it("tells a cloud folder's cloud and the mark of its account when it is read (EKR-172)", () => {
    const homes = [
      { key: 'aws', agent: 'claude', dir: '/aws', mark: { cloud: 'bedrock', account: 'bedrock:123456789012:us-east-1' } },
      { key: 'gcp', agent: 'claude', dir: '/gcp', mark: { cloud: 'vertex' } },
    ] as AccountHomeMock[]
    expect(foldersHere(contextOf(homes), new AccountIdentities({ read: () => '{}' }))).toEqual([
      { key: 'aws', agent: 'claude', email: null, cloud: 'bedrock', cloudAccount: 'bedrock:123456789012:us-east-1' },
      { key: 'gcp', agent: 'claude', email: null, cloud: 'vertex' },
    ])
  })

  it('reads the folders once in a synchronous run, anew in the next, with another salt or another set of folders (BTN-2158)', async () => {
    const homes = [{ key: 'copilot', agent: 'copilot', dir: '/copilot' }] as AccountHome[]
    const ctx = contextOf(homes, { copilot: TOKEN })
    const apiKeyOf = vi.spyOn(ctx.homes, 'apiKeyOf')
    const kept = keptFoldersHere(ctx, new AccountIdentities())
    const first = kept('salt-1')
    expect(kept('salt-1')).toBe(first)
    expect(apiKeyOf).toHaveBeenCalledTimes(1)

    expect(kept('salt-2')[0]).toHaveProperty('keyPrint', keyPrint('salt-2', TOKEN))
    expect(apiKeyOf).toHaveBeenCalledTimes(2)
    homes.push({ key: 'zen', agent: 'opencode', dir: '/zen' } as AccountHome)
    expect(kept('salt-1').map((folder) => folder.key)).toEqual(['copilot', 'zen'])

    await Promise.resolve()
    const calls = apiKeyOf.mock.calls.length
    expect(kept('salt-1')).not.toBe(first)
    expect(apiKeyOf.mock.calls.length).toBeGreaterThan(calls)
  })

  it("names a GitHub sign-in's folder by its user, not by its key's print (EKR-171)", () => {
    const homes = [
      { key: 'copilot', agent: 'copilot', dir: '/copilot' },
      { key: 'machine', agent: 'copilot', dir: '/machine' },
      { key: 'oc', agent: 'opencode', dir: '/oc' },
      { key: 'main', agent: 'claude', dir: '/main' },
    ] as AccountHome[]
    const ctx = contextOf(homes, { copilot: TOKEN, main: 'sk-ant-api03-fake' }, { copilot: '101', machine: '101', oc: '101', main: '999' })
    expect(foldersHere(ctx, new AccountIdentities({ read: () => undefined }), 'salt-1')).toEqual([
      { key: 'copilot', agent: 'copilot', email: null, signed: '101' },
      { key: 'machine', agent: 'copilot', email: null, signed: '101' },
      { key: 'oc', agent: 'opencode', email: null, signed: '101' },
      { key: 'main', agent: 'claude', email: null, keyPrint: keyPrint('salt-1', 'sk-ant-api03-fake') },
    ])
  })
})
