import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TerminalScreen } from '../terminal-screen.js'
import { AccountHomes } from './homes.js'
import { cleanOutput, loginCode, loginUrls, type AccountStatus } from './model.js'
import { AccountWatcher, type AccountWatcherOptions } from './watcher.js'

/** Sign-in output recorded from the real CLIs through a pipe, as the service reads it; codes and states are fakes. */
interface Recording {
  cli: string
  version: string
  command: string
  chunks: string[]
}

const FIXTURES = 'test/fixtures/sign-in'
const recording = (name: string): Recording => JSON.parse(readFileSync(join(FIXTURES, name), 'utf8')) as Recording
const replay = ({ chunks }: Recording) => chunks.reduce((screen, chunk) => screen.write(chunk), new TerminalScreen()).text()

describe('sign-in output of the real CLIs (BTN-1968)', () => {
  it("keeps OpenCode's spinner one line and its menu the answer chosen", () => {
    const copilot = recording('opencode-copilot-1.19.6.json')
    expect(cleanOutput(copilot.chunks.join('')).trim()).toBe([
      '┌  Add credential',
      '│',
      '◇  Select GitHub deployment type',
      '│  GitHub.com',
      '│',
      '●  Go to: https://github.com/login/device',
      '│',
      '●  Enter code: WDJB-MJHT',
      '│',
      '◓  Waiting for authorization',
    ].join('\n'))
    const chatgpt = recording('opencode-chatgpt-1.19.6.json')
    expect(cleanOutput(chatgpt.chunks.join('')).trim().split('\n').slice(-3)).toEqual(['●  Enter code: K7QZ-4MXPT', '│', '◒  Waiting for authorization..'])
  })

  it.each(readdirSync(FIXTURES))('%s: the link and the code stay, every line once', (name) => {
    const output = recording(name)
    const shown = replay(output)
    expect(shown).toBe(cleanOutput(output.chunks.join('')))
    expect(shown).not.toMatch(/\u001b|\r/)
    expect(shown.match(/Waiting for authorization/g)?.length ?? 0).toBeLessThanOrEqual(1)
    const raw = output.chunks.join('')
    for (const url of loginUrls(raw)) expect(shown).toContain(url)
    const code = loginCode(raw)
    if (code !== null) expect(shown).toContain(code)
    expect(loginUrls(raw)).not.toEqual([])
  })
})

const SIGNED_IN: AccountStatus = { loggedIn: true, email: 'john@example.com', authMethod: 'claude.ai', orgName: null, subscriptionType: 'max' }

let root: string | undefined
afterEach(() => {
  if (root !== undefined) rmSync(root, { recursive: true, force: true })
  root = undefined
})

function setup() {
  root = mkdtempSync(join(tmpdir(), 'even-keel-sign-in-output-'))
  const homes = new AccountHomes({ CLAUDE_CONFIG_DIR: join(root, 'none'), CODEX_HOME: join(root, 'none-codex') }, join(root, 'claude'), join(root, 'codex'), join(root, 'opencode'), join(root, 'copilot'))
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(), kill: () => true })
  const options = {
    homes, agentOf: () => ({ authStatus: async () => SIGNED_IN, login: () => child }), active: () => 'other',
    apps: { list: () => [] }, transportOf: () => null, nameOf: () => null, loginBlock: () => null,
    sessionsIn: () => [], projectsOn: () => [], pool: () => [], makeShared: vi.fn(), succeeded: () => {}, missing: () => [],
    online: async () => true, sessionsKnown: () => true, removing: () => false, configPending: () => false,
    limits: () => null, usage: () => ({ state: 'ok' }), loginTimeoutMs: 60_000,
    checkKey: async () => ({ state: 'ok' }), keyCheckMs: 60 * 60_000, checkCredit: async () => ({ state: 'unknown', reason: 'none' }), creditCheckMs: 60 * 60_000,
    organizations: { of: () => undefined, note: () => {}, forget: () => {} },
    now: () => new Date(), onChange: () => {}, onError: (error: unknown) => { throw error },
  } as unknown as AccountWatcherOptions
  return { accounts: new AccountWatcher(options), child }
}

describe('the sign-in window', () => {
  it("shows OpenCode's spinner as one line however the pipe cuts it, the code and the link above it", () => {
    const { accounts, child } = setup()
    accounts.add('opencode', 'copilot')
    const bytes = Buffer.from(recording('opencode-copilot-1.19.6.json').chunks.join(''), 'utf8')
    for (let at = 0; at < bytes.length; at += 7) child.stdout.emit('data', bytes.subarray(at, at + 7))
    const login = accounts.view.login!
    expect(login.deviceCode).toBe('WDJB-MJHT')
    expect(login.urls).toEqual(['https://github.com/login/device'])
    expect(login.output.split('\n').slice(-4)).toEqual(['│', '●  Enter code: WDJB-MJHT', '│', '◓  Waiting for authorization'])
    expect(login.output).not.toContain('�')

    child.emit('close', 1)
    expect(accounts.view.login!.error).toMatchObject({ code: 'login.exited', detail: '◓  Waiting for authorization' })
  })
})
