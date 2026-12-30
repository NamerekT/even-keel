import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AccountHomes, type AccountHome } from './homes.js'
import type { AccountStatus } from './model.js'
import { AccountWatcher, type AccountWatcherOptions } from './watcher.js'

const SIGNED_IN: AccountStatus = { loggedIn: true, email: 'john@example.com', authMethod: 'claude.ai', orgName: null, subscriptionType: 'max' }
const MANUAL = 'https://claude.ai/oauth/authorize?code=true&redirect_uri=https%3A%2F%2Fplatform.claude.com%2Foauth%2Fcode%2Fcallback'
const LOCAL = 'https://claude.ai/oauth/authorize?code=true&redirect_uri=http%3A%2F%2Flocalhost%3A54321%2Fcallback'

let root: string
afterEach(() => rmSync(root, { recursive: true, force: true }))

function setup(log?: (line: string) => void, loginTimeoutMs = 60_000, container = false) {
  root = mkdtempSync(join(tmpdir(), 'even-keel-local-link-'))
  const homes = new AccountHomes({ CLAUDE_CONFIG_DIR: join(root, 'none'), CODEX_HOME: join(root, 'none-codex') }, join(root, 'claude'), join(root, 'codex'), join(root, 'opencode'), join(root, 'copilot'))
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(), kill: vi.fn() })
  let onLink: ((url: string) => void) | undefined
  const login = (_home: AccountHome, _method?: string, onLocalLink?: (url: string) => void) => {
    onLink = onLocalLink
    return child
  }
  const issueToken = (_home: AccountHome, _events: unknown, onLocalLink?: (url: string) => void) => {
    onLink = onLocalLink
    return child
  }
  const options = {
    homes, agentOf: () => ({ authStatus: async () => SIGNED_IN, login, issueToken }), active: () => 'other', container,
    apps: { list: () => [] }, transportOf: () => null, nameOf: () => null, loginBlock: () => null,
    sessionsIn: () => [], projectsOn: () => [], pool: () => [], makeShared: vi.fn(), succeeded: () => {}, missing: () => [],
    online: async () => true, sessionsKnown: () => true, removing: () => false, configPending: () => false,
    limits: () => null, usage: () => ({ state: 'ok' }), loginTimeoutMs, log,
    checkKey: async () => ({ state: 'ok' }), keyCheckMs: 60 * 60_000, checkCredit: async () => ({ state: 'unknown', reason: 'none' }), creditCheckMs: 60 * 60_000,
    organizations: { of: () => undefined, note: () => {}, forget: () => {} },
    now: () => new Date(), onChange: () => {}, onError: (error: unknown) => { throw error },
  } as unknown as AccountWatcherOptions
  return { accounts: new AccountWatcher(options), child, link: (url: string) => onLink?.(url) }
}

describe('the link that signs in on this computer (BTN-1292)', () => {
  it('keeps the CLI’s own link apart from the printed one', () => {
    const { accounts, child, link } = setup()
    accounts.add('claude')
    expect(accounts.view.login).not.toHaveProperty('localUrl')
    child.stdout.write(`Open this link to sign in:\n${MANUAL}\n`)
    link(LOCAL)
    expect(accounts.view.login).toMatchObject({ urls: [MANUAL], localUrl: LOCAL })
  })

  it('ignores a link of a sign-in that is already over', async () => {
    const { accounts, child, link } = setup()
    accounts.add('claude')
    accounts.cancel()
    link(LOCAL)
    expect(accounts.view.login).toBeNull()
    child.emit('close', 0)
    await vi.waitFor(() => expect(accounts.view.login).toBeNull())
  })
})

describe('a hub in a container, whose CLI listens where no browser reaches (BTN-2700)', () => {
  it('offers only the printed link of a sign-in', () => {
    const { accounts, child, link } = setup(undefined, 60_000, true)
    accounts.add('claude')
    child.stdout.write(`Open this link to sign in:\n${MANUAL}\n`)
    link(LOCAL)
    expect(accounts.view.login).toMatchObject({ urls: [MANUAL] })
    expect(accounts.view.login).not.toHaveProperty('localUrl')
  })

  it('offers no such link while a long token is issued', () => {
    const { accounts, link } = setup(undefined, 60_000, true)
    accounts.issueToken({ name: 'Spare', asked: {} })
    link(LOCAL)
    expect(accounts.view.login).toMatchObject({ token: {} })
    expect(accounts.view.login).not.toHaveProperty('localUrl')
  })
})

describe('a sign-in that ends without success leaves its output in the log (BTN-1969)', () => {
  it('logs a cancelled sign-in and stops its CLI', () => {
    const lines: string[] = []
    const { accounts, child } = setup((line) => lines.push(line))
    accounts.add('claude')
    child.stdout.write(`Open this link to sign in:\n${MANUAL}\n`)
    accounts.cancel()
    expect(child.kill).toHaveBeenCalled()
    expect(lines).toEqual([expect.stringMatching(/^login: claude started \S+ cancelled; output: Open this link to sign in: \| https:\/\/claude\.ai\/oauth\/authorize\?…$/)])
    child.emit('close', null)
    expect(lines).toHaveLength(1)
  })

  it('logs a sign-in that timed out or exited with an error', () => {
    vi.useFakeTimers()
    try {
      const lines: string[] = []
      const timedOut = setup((line) => lines.push(line), 1_000)
      timedOut.accounts.add('claude')
      vi.advanceTimersByTime(1_000)
      expect(timedOut.child.kill).toHaveBeenCalled()
      expect(lines.at(-1)).toMatch(/ timed out after 0 min; output: \(none\)$/)
      rmSync(root, { recursive: true, force: true })
      const exited = setup((line) => lines.push(line))
      exited.accounts.add('claude')
      exited.child.stderr.write('error: refused\n')
      exited.child.emit('close', 1)
      expect(lines.at(-1)).toMatch(/ exited with code 1; output: error: refused$/)
      expect(lines).toHaveLength(2)
    } finally {
      vi.useRealTimers()
    }
  })
})
