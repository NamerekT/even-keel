import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { OpenCodeCli } from '../opencode/cli.js'
import { readAuth, signInMethod } from '../opencode/home.js'
import { TurnRegistry } from '../codex/turns.js'
import { AccountHomes } from './homes.js'
import { AccountWatcher, type AccountWatcherOptions } from './watcher.js'

let root: string
let accounts: AccountWatcher | undefined
afterEach(() => {
  accounts?.cancel()
  accounts = undefined
  rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
})

const CHATGPT = { openai: { type: 'oauth', access: 'fake-access', refresh: 'fake-refresh', expires: 0 } }
const COPILOT = { 'github-copilot': { type: 'oauth', access: 'fake-access', refresh: 'fake-refresh', expires: 0 } }

/** An OpenCode folder signed in as `auth` says; Node plays OpenCode 2, its `auth` command noting what it was asked. */
function setup(auth: Record<string, unknown>) {
  root = mkdtempSync(join(tmpdir(), 'even-keel-renew-opencode-'))
  const homes = new AccountHomes({ CLAUDE_CONFIG_DIR: join(root, 'none'), CODEX_HOME: join(root, 'no-codex') }, join(root, 'claude'), join(root, 'codex'), join(root, 'opencode'), join(root, 'copilot'))
  const home = homes.place(homes.pending(new Date(), 'opencode'), 'john@example.com')
  mkdirSync(join(home.dir, 'data', 'opencode'), { recursive: true })
  writeFileSync(join(home.dir, 'data', 'opencode', 'auth.json'), JSON.stringify(auth))
  const calls = join(root, 'calls')
  // Stays running, as a sign-in that waits for the browser.
  writeFileSync(join(home.dir, 'auth'), `require('node:fs').writeFileSync(${JSON.stringify(calls)}, process.argv.slice(2).join(' '))\nsetInterval(() => {}, 1000)`)
  const cli = new OpenCodeCli(() => process.execPath, 20_000, () => process.env, new TurnRegistry(root), undefined, { of: async () => 2, now: () => 2 })
  const agent = {
    authStatus: cli.authStatus.bind(cli),
    login: cli.login.bind(cli),
    signInMethod: (at: typeof home) => signInMethod(readAuth(at.dir)),
  }
  const options = {
    homes, agentOf: () => agent, active: () => 'other',
    apps: { list: () => [] }, transportOf: () => null, nameOf: () => null, loginBlock: () => null,
    signedInAs: () => ({ last: null, former: null }),
    sessionsIn: () => [], projectsOn: () => [], pool: () => [], makeShared: vi.fn(), succeeded: () => {}, missing: () => [],
    online: async () => true, sessionsKnown: () => true, removing: () => false, configPending: () => false,
    limits: () => null, usage: () => ({ state: 'ok' }), loginTimeoutMs: 60_000, log: vi.fn(),
    now: () => new Date(), onChange: () => {}, onError: (error: unknown) => { throw error },
    forget: vi.fn(), organizations: { forget: vi.fn() }, managementKeys: { forget: vi.fn() },
  } as unknown as AccountWatcherOptions
  accounts = new AccountWatcher(options)
  const asked = () => vi.waitFor(() => {
    expect(existsSync(calls)).toBe(true)
    return readFileSync(calls, 'utf8')
  }, { timeout: 20_000 })
  return { accounts, home, asked }
}

describe('a sign-in again of an OpenCode folder (BTN-2601)', { timeout: 40_000 }, () => {
  it.each([['chatgpt', CHATGPT, 'login openai'], ['copilot', COPILOT, 'login github-copilot']])(
    'goes the way the folder signed in: %s', async (method, auth, command) => {
      const { accounts, home, asked } = setup(auth)
      await accounts.refresh()
      expect(accounts.view.accounts[0]).toMatchObject({ signInMethod: method })
      accounts.renew(home.key)
      expect(accounts.view.login).toMatchObject({ target: home.key, method })
      expect(await asked()).toContain(command)
    })

  it.each([['both providers', { ...CHATGPT, ...COPILOT }], ['neither', {}]])('asks for the way with %s', async (_, auth) => {
    const { accounts, home, asked } = setup(auth)
    await accounts.refresh()
    expect(accounts.view.accounts[0]).not.toHaveProperty('signInMethod')
    expect(() => accounts.renew(home.key)).toThrow(expect.objectContaining({ notice: { code: 'login.method', params: { method: '', known: ['chatgpt', 'copilot'] } } }))
    accounts.renew(home.key, 'copilot')
    expect(await asked()).toContain('login github-copilot')
  })

  it('takes the way the command names over the folder\'s', async () => {
    const { accounts, home, asked } = setup(CHATGPT)
    await accounts.refresh()
    accounts.renew(home.key, 'copilot')
    expect(await asked()).toContain('login github-copilot')
  })

  it('takes a way left out through the link as none', async () => {
    const { accounts, home, asked } = setup(CHATGPT)
    await accounts.refresh()
    accounts.renew(home.key, null)
    expect(await asked()).toContain('login openai')
  })
})
