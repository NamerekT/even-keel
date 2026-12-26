import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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

interface Auth {
  email: string
  token: string
}

const authOf = (dir: string): Auth | undefined => (existsSync(join(dir, 'auth.json')) ? (JSON.parse(readFileSync(join(dir, 'auth.json'), 'utf8')) as Auth) : undefined)

/**
 * A signed-in Codex folder of John's and a CLI faked the way Codex 0.173 behaves: `login --device-auth` signs its
 * folder out first, and a sign-out revokes the folder's tokens on the server (EKR-191).
 */
function setup() {
  root = mkdtempSync(join(tmpdir(), 'even-keel-renew-codex-'))
  const codexRoot = join(root, 'codex')
  const homes = new AccountHomes({ CLAUDE_CONFIG_DIR: join(root, 'none'), CODEX_HOME: join(root, 'no-codex') }, join(root, 'claude'), codexRoot, join(root, 'opencode'), join(root, 'copilot'))
  const home = homes.place(homes.pending(new Date(), 'codex'), JOHN)
  writeFileSync(join(home.dir, 'auth.json'), JSON.stringify({ email: JOHN, token: 'john-1' }))
  writeFileSync(join(home.dir, 'config.toml'), 'forced_login_method = "chatgpt"\n')
  const revoked = new Set<string>()
  const signOut = (dir: string) => {
    const auth = authOf(dir)
    if (auth !== undefined) revoked.add(auth.token)
    rmSync(join(dir, 'auth.json'), { force: true })
  }
  let signingIn: string | undefined
  const authStatus = vi.fn(async (at: AccountHome): Promise<AccountStatus> => {
    const email = authOf(at.dir)?.email ?? null
    return { loggedIn: email !== null, authMethod: email === null ? null : 'chatgpt', email, orgName: null, subscriptionType: email === null ? null : 'free' }
  })
  const logout = vi.fn(async (at: AccountHome) => signOut(at.dir))
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(), kill: vi.fn() })
  const login = vi.fn((at: AccountHome) => {
    signingIn = at.dir
    signOut(at.dir)
    return child
  })
  const signIn = (email: string, token: string) => writeFileSync(join(signingIn!, 'auth.json'), JSON.stringify({ email, token }))
  const options = {
    homes, agentOf: () => ({ authStatus, logout, login }), active: () => 'other',
    apps: { list: () => [] }, transportOf: () => null, nameOf: () => null, loginBlock: () => null,
    signedInAs: () => ({ last: JOHN, former: null }),
    sessionsIn: () => [], projectsOn: () => [], pool: () => [], makeShared: vi.fn(), succeeded: () => {}, missing: () => [],
    online: async () => true, sessionsKnown: () => true, removing: () => false, configPending: () => false,
    limits: () => null, usage: () => ({ state: 'ok' }), loginTimeoutMs: 60_000, log: vi.fn(),
    now: () => new Date(), onChange: () => {}, onError: (error: unknown) => { throw error },
    forget: vi.fn(), organizations: { forget: vi.fn() }, managementKeys: { forget: vi.fn() },
  } as unknown as AccountWatcherOptions
  const pendingLeft = () => readdirSync(codexRoot).filter((name) => name.startsWith('.pending-'))
  return { accounts: new AccountWatcher(options), home, child, login, logout, signIn, revoked, pendingLeft, signingIn: () => signingIn }
}

it('signs a Codex folder in again in a folder of its own, its config copied there (EKR-191)', async () => {
  const { accounts, home, login, signingIn } = setup()
  await accounts.refresh()
  accounts.renew(home.key)
  expect(login).toHaveBeenCalledOnce()
  expect(signingIn()).not.toBe(home.dir)
  expect(readFileSync(join(signingIn()!, 'config.toml'), 'utf8')).toContain('forced_login_method')
  expect(authOf(home.dir)).toEqual({ email: JOHN, token: 'john-1' })
})

it('keeps the Codex folder signed in after a cancelled sign-in again (EKR-191)', async () => {
  const { accounts, home, child, revoked, pendingLeft } = setup()
  await accounts.refresh()
  accounts.renew(home.key)
  accounts.cancel()
  child.emit('close', null)
  expect(authOf(home.dir)).toEqual({ email: JOHN, token: 'john-1' })
  expect(revoked.has('john-1')).toBe(false)
  await vi.waitFor(() => expect(pendingLeft()).toEqual([]))
})

it('keeps the Codex folder signed in after a failed sign-in again (EKR-191)', async () => {
  const { accounts, home, child, revoked, pendingLeft } = setup()
  await accounts.refresh()
  accounts.renew(home.key)
  child.emit('close', 1)
  expect(accounts.view.login?.error?.code).toBe('login.exited')
  expect(authOf(home.dir)).toEqual({ email: JOHN, token: 'john-1' })
  expect(revoked.has('john-1')).toBe(false)
  await vi.waitFor(() => expect(pendingLeft()).toEqual([]))
})

it('keeps the Codex folder signed in, its tokens alive, when another account is refused (EKR-191)', async () => {
  const { accounts, home, child, logout, signIn, revoked, pendingLeft } = setup()
  await accounts.refresh()
  accounts.renew(home.key)
  signIn(JANE, 'jane-1')
  child.emit('close', 0)
  await vi.waitFor(() => expect(accounts.view.login?.error?.code).toBe('account.otherSignIn'))
  expect(logout).toHaveBeenCalledOnce()
  expect(revoked).toEqual(new Set(['jane-1']))
  expect(authOf(home.dir)).toEqual({ email: JOHN, token: 'john-1' })
  await vi.waitFor(() => expect(pendingLeft()).toEqual([]))
})

it('moves the own account sign-in again into the Codex folder (EKR-191)', async () => {
  const { accounts, home, child, logout, signIn, pendingLeft } = setup()
  await accounts.refresh()
  accounts.renew(home.key)
  signIn(JOHN, 'john-2')
  child.emit('close', 0)
  await vi.waitFor(() => expect(accounts.view.login).toBeNull())
  expect(logout).not.toHaveBeenCalled()
  expect(authOf(home.dir)).toEqual({ email: JOHN, token: 'john-2' })
  expect(pendingLeft()).toEqual([])
  expect(accounts.view.accounts.find((entry) => entry.key === home.key)?.status?.email).toBe(JOHN)
})

it('keeps a cancel made after the Codex CLI ended: the new sign-in still lands (EKR-191)', async () => {
  const { accounts, home, child, signIn, pendingLeft } = setup()
  await accounts.refresh()
  accounts.renew(home.key)
  signIn(JOHN, 'john-2')
  child.emit('close', 0)
  accounts.cancel()
  expect(accounts.view.login).toBeNull()
  await vi.waitFor(() => expect(authOf(home.dir)).toEqual({ email: JOHN, token: 'john-2' }))
  await vi.waitFor(() => expect(pendingLeft()).toEqual([]))
  expect(accounts.view.login).toBeNull()
})
