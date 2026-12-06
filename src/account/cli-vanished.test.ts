import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AccountHomes } from './homes.js'
import { AccountWatcher, CLI_GONE_RETRY_MS, type AccountWatcherOptions } from './watcher.js'

const KEY = 'sk-ant-api03-FAKE0000000000000000000000000000-somekey'
const STATUS = { loggedIn: true, authMethod: 'api_key', email: null, orgName: null, subscriptionType: null }

/** What `execFile` rejects with when the binary is not there at the moment of the spawn. */
function spawnMissing(): Error {
  const spawn = Object.assign(new Error('spawn claude ENOENT'), { code: 'ENOENT', syscall: 'spawn claude', path: 'claude' })
  return new Error('claude auth status in work: spawn claude ENOENT', { cause: spawn })
}

describe('AccountWatcher: the CLI gone for a moment (EKR-186)', () => {
  let root: string
  afterEach(() => {
    vi.useRealTimers()
    rmSync(root, { recursive: true, force: true })
  })

  /** A watcher over one Claude folder `work` whose `claude auth status` answers by `answers`, one per check. */
  async function watcher(answers: (() => typeof STATUS)[]) {
    root = mkdtempSync(join(tmpdir(), 'even-keel-cli-gone-'))
    const homes = new AccountHomes({ CLAUDE_CONFIG_DIR: join(root, 'no-global'), CODEX_HOME: join(root, 'no-codex') }, join(root, 'claude'), join(root, 'codex'), join(root, 'opencode'), join(root, 'copilot'))
    homes.addApiKey('work', KEY)
    let checks = 0
    const logged: string[] = []
    const options = {
      homes,
      agentOf: () => ({ authStatus: async () => (answers[Math.min(checks++, answers.length - 1)]!)() }),
      apps: { list: () => [] },
      active: () => 'work',
      nameOf: () => null,
      transportOf: () => null,
      loginBlock: () => null,
      sessionsIn: () => [],
      projectsOn: () => [],
      pool: () => [],
      missing: () => [],
      online: async () => true,
      sessionsKnown: () => true,
      removing: () => false,
      configPending: () => false,
      limits: () => null,
      usage: () => ({ state: 'ok' }),
      checkKey: async () => ({ state: 'ok' }),
      keyCheckMs: 60 * 60_000,
      checkCredit: async () => ({ state: 'unknown', reason: 'none' }),
      creditCheckMs: 60 * 60_000,
      organizations: { of: () => undefined, note: () => {}, forget: () => {} },
      now: () => new Date('2026-12-06T11:00:00.000Z'),
      onChange: () => {},
      onError: (error: unknown) => void logged.push(error instanceof Error ? error.message : String(error)),
    } as unknown as AccountWatcherOptions
    const accounts = new AccountWatcher(options)
    return { accounts, logged, checks: () => checks }
  }

  const ok = () => STATUS
  const gone = () => {
    throw spawnMissing()
  }

  it('keeps the card as it was and checks again a few seconds later', async () => {
    vi.useFakeTimers()
    const { accounts, logged, checks } = await watcher([ok, gone, ok])
    await accounts.refresh()
    await accounts.refresh()
    expect(accounts.view.accounts[0]!.error).toBeNull()
    expect(accounts.view.accounts[0]!.status).toEqual(expect.objectContaining({ loggedIn: true }))
    expect(logged).toEqual(['claude auth status in work: spawn claude ENOENT'])
    await vi.advanceTimersByTimeAsync(CLI_GONE_RETRY_MS)
    expect(checks()).toBe(3)
    expect(accounts.view.accounts[0]!.error).toBeNull()
  })

  it('shows the error once it repeats', async () => {
    vi.useFakeTimers()
    const { accounts, checks } = await watcher([ok, gone, gone])
    await accounts.refresh()
    await accounts.refresh()
    await vi.advanceTimersByTimeAsync(CLI_GONE_RETRY_MS)
    expect(checks()).toBe(3)
    expect(accounts.view.accounts[0]!.error).toEqual({ code: 'text', params: { text: 'claude auth status in work: spawn claude ENOENT' } })
  })

  it('shows the error at once when the CLI never ran in the folder', async () => {
    const { accounts } = await watcher([gone])
    await accounts.refresh()
    expect(accounts.view.accounts[0]!.error).not.toBeNull()
  })
})
