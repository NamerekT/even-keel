import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { afterEach, expect, it, vi } from 'vitest'
import { AccountHomes, type AccountHome } from './homes.js'
import type { AccountStatus } from './model.js'
import { AccountWatcher, type AccountWatcherOptions } from './watcher.js'

let root: string
afterEach(() => rmSync(root, { recursive: true, force: true }))

const JOHN = 'john@example.com'
const JANE = 'jane@example.com'

/** A Claude folder of John's whose sign-in ended, its account known only from `.claude.json` and the ledger. */
function setup(ledgerEmail: string | null = JOHN) {
  root = mkdtempSync(join(tmpdir(), 'even-keel-renew-own-'))
  const homes = new AccountHomes({ CLAUDE_CONFIG_DIR: join(root, 'none'), CODEX_HOME: join(root, 'no-codex') }, join(root, 'claude'), join(root, 'codex'), join(root, 'opencode'), join(root, 'copilot'))
  const home = homes.place(homes.pending(new Date(), 'claude'), JOHN)
  const credentials = join(home.dir, '.credentials.json')
  const config = join(home.dir, '.claude.json')
  writeFileSync(config, JSON.stringify({ oauthAccount: { emailAddress: JOHN, accountUuid: 'u-john' }, projects: {} }))
  const signIn = (email: string) => {
    writeFileSync(credentials, JSON.stringify({ claudeAiOauth: { accessToken: `token-of-${email}` } }))
    const body = JSON.parse(readFileSync(config, 'utf8')) as Record<string, unknown>
    writeFileSync(config, JSON.stringify({ ...body, oauthAccount: { emailAddress: email, accountUuid: `u-${email}` } }))
  }
  const authStatus = vi.fn(async (_home: AccountHome): Promise<AccountStatus> => {
    const email = existsSync(credentials) ? (JSON.parse(readFileSync(config, 'utf8')) as { oauthAccount: { emailAddress: string } }).oauthAccount.emailAddress : null
    return { loggedIn: email !== null, authMethod: email === null ? null : 'claude.ai', email, orgName: null, subscriptionType: email === null ? null : 'max' }
  })
  const logout = vi.fn(async () => {
    rmSync(credentials, { force: true })
    const { oauthAccount: _gone, ...rest } = JSON.parse(readFileSync(config, 'utf8')) as Record<string, unknown>
    writeFileSync(config, JSON.stringify(rest))
  })
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough() })
  const options = {
    homes, agentOf: () => ({ authStatus, logout, login: () => child }), active: () => 'other',
    apps: { list: () => [] }, transportOf: () => null, nameOf: () => null, loginBlock: () => null,
    signedInAs: () => ({ last: ledgerEmail, former: null }),
    sessionsIn: () => [], projectsOn: () => [], pool: () => [], makeShared: vi.fn(), missing: () => [],
    online: async () => true, sessionsKnown: () => true, removing: () => false, configPending: () => false,
    limits: () => null, usage: () => ({ state: 'ok' }), loginTimeoutMs: 60_000, log: vi.fn(),
    now: () => new Date(), onChange: () => {}, onError: (error: unknown) => { throw error },
    forget: vi.fn(), organizations: { forget: vi.fn() }, managementKeys: { forget: vi.fn() },
  } as unknown as AccountWatcherOptions
  return { accounts: new AccountWatcher(options), home, credentials, config, signIn, logout, child }
}

it('refuses a sign-in again as another account and puts the folder back as it was (EKR-183)', async () => {
  const { accounts, home, credentials, config, signIn, logout, child } = setup()
  await accounts.refresh()
  accounts.renew(home.key)
  expect(accounts.view.login?.as).toBe(JOHN)
  signIn(JANE)
  // A poll mid-sign-in keeps the folder's status, so Jane's e-mail never reaches the ledger.
  await accounts.refresh()
  expect(accounts.view.accounts.find((entry) => entry.key === home.key)?.status?.email).toBeNull()
  child.emit('close', 0)
  await vi.waitFor(() => expect(accounts.view.login?.error?.code).toBe('account.otherSignIn'))
  expect(accounts.view.login?.error?.params).toEqual({ expected: JOHN, got: JANE })
  expect(logout).toHaveBeenCalledOnce()
  expect(existsSync(credentials)).toBe(false)
  expect(JSON.parse(readFileSync(config, 'utf8'))).toEqual({ oauthAccount: { emailAddress: JOHN, accountUuid: 'u-john' }, projects: {} })
})

it('lets the folder own account sign in again', async () => {
  const { accounts, home, signIn, logout, child } = setup()
  await accounts.refresh()
  accounts.renew(home.key)
  signIn(JOHN)
  child.emit('close', 0)
  await vi.waitFor(() => expect(accounts.view.login).toBeNull())
  expect(logout).not.toHaveBeenCalled()
  await vi.waitFor(() => expect(accounts.view.accounts.find((entry) => entry.key === home.key)?.status?.email).toBe(JOHN))
})

it('lets any account in where the folder has no known one', async () => {
  const { accounts, home, signIn, logout, child } = setup(null)
  await accounts.refresh()
  accounts.renew(home.key)
  expect(accounts.view.login?.as).toBeUndefined()
  signIn(JANE)
  child.emit('close', 0)
  await vi.waitFor(() => expect(accounts.view.login).toBeNull())
  expect(logout).not.toHaveBeenCalled()
})
