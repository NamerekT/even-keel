import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { afterEach, expect, it, vi } from 'vitest'
import { authFile, parseAuth, readAuth } from '../opencode/home.js'
import { AccountHomes, type AccountHome } from './homes.js'
import type { AccountStatus } from './model.js'
import { AccountWatcher, type AccountWatcherOptions } from './watcher.js'

let root: string
afterEach(() => rmSync(root, { recursive: true, force: true }))

const JOHN = 'john@example.com'
const JANE = 'jane@example.com'

/** A Claude folder of John's whose sign-in ended, its account known only from `.claude.json` and the ledger. */
function setup(ledgerEmail: string | null = JOHN, onChange: () => void = () => {}) {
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
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(), kill: vi.fn() })
  const options = {
    homes, agentOf: () => ({ authStatus, logout, login: () => child }), active: () => 'other',
    apps: { list: () => [] }, transportOf: () => null, nameOf: () => null, loginBlock: () => null,
    signedInAs: () => ({ last: ledgerEmail, former: null }),
    sessionsIn: () => [], projectsOn: () => [], pool: () => [], makeShared: vi.fn(), succeeded: () => {}, missing: () => [],
    online: async () => true, sessionsKnown: () => true, removing: () => false, configPending: () => false,
    limits: () => null, usage: () => ({ state: 'ok' }), loginTimeoutMs: 60_000, log: vi.fn(),
    now: () => new Date(), onChange, onError: (error: unknown) => { throw error },
    forget: vi.fn(), organizations: { forget: vi.fn() }, managementKeys: { forget: vi.fn() },
  } as unknown as AccountWatcherOptions
  return { accounts: new AccountWatcher(options), options, home, credentials, config, signIn, logout, child }
}

it.each([
  ['ChatGPT', 'openai', undefined, 'chatgpt'],
  ['Copilot', 'github-copilot', undefined, 'copilot'],
  ['the way picked', 'openai', 'copilot', 'copilot'],
])('signs an OpenCode folder in again by %s (BTN-2560)', async (_name, provider, picked, method) => {
  const { accounts, options, home: claude, child } = setup()
  const { homes } = options
  const home = homes.place(homes.pending(new Date(), 'opencode'), JANE)
  mkdirSync(dirname(authFile(home.dir)), { recursive: true })
  writeFileSync(authFile(home.dir), JSON.stringify({ [provider]: { type: 'oauth', access: 'fake' } }))
  const login = vi.fn((_home: AccountHome, _method?: string) => child)
  options.agentOf = (() => ({ authStatus: async (of: AccountHome) => of.key === claude.key ? { loggedIn: false, authMethod: null, email: null, orgName: null, subscriptionType: null } : parseAuth(readAuth(of.dir)), login })) as never
  await accounts.refresh()
  accounts.renew(home.key, picked)
  expect(login.mock.calls[0]?.[1]).toBe(method)
  expect(accounts.view.login?.method).toBe(method)
})

it('asks the way of an OpenCode folder that does not tell it (BTN-2560)', async () => {
  const { accounts, options, child } = setup()
  const home = options.homes.place(options.homes.pending(new Date(), 'opencode'), JANE)
  const login = vi.fn((_home: AccountHome, method?: string) => {
    if (method === undefined) throw new Error('no method')
    return child
  })
  options.agentOf = (() => ({ authStatus: async () => parseAuth(undefined), login })) as never
  await accounts.refresh()
  expect(() => accounts.renew(home.key)).toThrow('no method')
})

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

it.each([
  ['took the other sign-in back itself', async () => true, false],
  ['failed to', async () => { throw new Error('locked') }, false],
  ['has files to put back', async () => false, true],
] as const)('signs the folder out after a refusal only when the agent %s (BTN-2327)', async (_name, undoLogin, signedOut) => {
  const { accounts, options, home, signIn, logout, child } = setup()
  const agent = options.agentOf(home)
  options.agentOf = () => ({ ...agent, undoLogin })
  options.onError = vi.fn()
  await accounts.refresh()
  accounts.renew(home.key)
  signIn(JANE)
  child.emit('close', 0)
  await vi.waitFor(() => expect(accounts.view.login?.error?.code).toBe('account.otherSignIn'))
  expect(logout).toHaveBeenCalledTimes(signedOut ? 1 : 0)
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

it('closes the sign-in window only with the folder already re-read (EKR-180)', async () => {
  const seen: { open: boolean; email: string | null | undefined }[] = []
  const watch = () => seen.push({ open: accounts.view.login !== null, email: accounts.view.accounts.find((entry) => entry.key === home.key)?.status?.email })
  const { accounts, home, signIn, child } = setup(JOHN, () => watch())
  await accounts.refresh()
  accounts.renew(home.key)
  signIn(JOHN)
  seen.length = 0
  child.emit('close', 0)
  await vi.waitFor(() => expect(accounts.view.login).toBeNull())
  expect(seen.find((view) => !view.open)).toEqual({ open: false, email: JOHN })
  expect(seen.filter((view) => !view.open)).toHaveLength(1)
})

it('keeps a cancel made while the folder is re-read after a sign-in (EKR-180)', async () => {
  const { accounts, home, signIn, child } = setup()
  await accounts.refresh()
  accounts.renew(home.key)
  signIn(JOHN)
  child.emit('close', 0)
  accounts.cancel()
  expect(accounts.view.login).toBeNull()
  await vi.waitFor(() => expect(accounts.view.accounts.find((entry) => entry.key === home.key)?.status?.email).toBe(JOHN))
  expect(accounts.view.login).toBeNull()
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
