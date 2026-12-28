import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { AccountLogin } from '../../../src/account/model.js'
import type { MachineSignIn } from '../../../src/state.js'
import { issueCommand, machineSend, retryBody, signCommand, tokenCommand } from './commands.js'
import type { Plan } from './plan.js'

const machine: MachineSignIn = { machine: 'machine-1', name: 'Example laptop', online: true, accounts: [], login: null, missing: [] }
const onHub: Plan = { step: { do: 'add' } }
const there: Plan = { machine, step: { do: 'add' } }

describe('signCommand', () => {
  it('adds or renews on the hub, and signs in on the machine', () => {
    expect(signCommand(onHub, 'codex', undefined, undefined)).toEqual(['account/add', { agent: 'codex' }])
    expect(signCommand(onHub, 'opencode', 'work', 'copilot')).toEqual(['account/renew', { account: 'work', method: 'copilot' }])
    expect(signCommand(there, 'claude', 'work', undefined)).toEqual(['machines/login', { machine: 'machine-1', agent: 'claude', account: 'work' }])
    expect(signCommand(there, 'opencode', undefined, 'none')).toEqual(['machines/login', { machine: 'machine-1', agent: 'opencode', method: 'none' }])
  })
})

describe('tokenCommand', () => {
  it("replaces the folder's own secret, else ties a long token to the account", () => {
    expect(tokenCommand(onHub, { folder: 'ci', replace: true }, 'x')).toEqual(['account/key', { account: 'ci', key: 'x' }])
    expect(tokenCommand(there, { folder: 'ci', replace: true }, 'x')).toEqual(['machines/account/key', { machine: 'machine-1', account: 'ci', key: 'x' }])
    expect(tokenCommand(onHub, { folder: 'john', hubKey: 'john' }, 'x')).toEqual(['account/token', { name: '', token: 'x', sameAs: 'john' }])
    expect(tokenCommand(there, { hubKey: 'john' }, 'x')).toEqual(['machines/token', { machine: 'machine-1', account: 'john', token: 'x' }])
    expect(tokenCommand(there, { folder: 'ann' }, 'x')).toEqual(['machines/token', { machine: 'machine-1', folder: 'ann', token: 'x' }])
  })
})

describe('issueCommand (BTN-2562)', () => {
  it('asks for the token where a pasted one would go', () => {
    expect(issueCommand(onHub, { folder: 'ci', replace: true })).toEqual(['account/setupToken', { folder: 'ci', replace: true }])
    expect(issueCommand(onHub, { folder: 'john', hubKey: 'john' })).toEqual(['account/setupToken', { sameAs: 'john' }])
    expect(issueCommand(there, { folder: 'ci', replace: true })).toEqual(['machines/setupToken', { machine: 'machine-1', folder: 'ci', replace: true }])
    expect(issueCommand(there, { hubKey: 'john' })).toEqual(['machines/setupToken', { machine: 'machine-1', account: 'john' }])
    expect(issueCommand(there, { folder: 'ann' })).toEqual(['machines/setupToken', { machine: 'machine-1', folder: 'ann' }])
  })
})

describe('retryBody', () => {
  const login = (patch: Partial<AccountLogin> = {}): AccountLogin =>
    ({ agent: 'claude', target: null, startedAt: '2026-10-24T10:00:00.000Z', urls: [], deviceCode: null, output: '', error: null, codeSent: false, ...patch })

  it('starts the same sign-in again, by the method it was started with', () => {
    expect(retryBody(login())).toEqual(['account/add', { agent: 'claude' }])
    expect(retryBody(login({ agent: 'opencode', method: 'copilot' }))).toEqual(['account/add', { agent: 'opencode', method: 'copilot' }])
    expect(retryBody(login({ target: 'work' }))).toEqual(['account/renew', { account: 'work' }])
    expect(retryBody(login({ agent: 'opencode', target: 'work', method: 'copilot' }))).toEqual(['account/renew', { account: 'work', method: 'copilot' }])
  })

  it('asks for a token again as it was asked, a replacement included', () => {
    expect(retryBody(login({ target: 'ci', token: { folder: 'ci', replace: true } }))).toEqual(['account/setupToken', { folder: 'ci', replace: true }])
    expect(retryBody(login({ token: { name: 'Spare', sameAs: 'john' } }))).toEqual(['account/setupToken', { name: 'Spare', sameAs: 'john' }])
  })
})

describe('machineSend', () => {
  it('sends the steps of a sign-in to its machine', async () => {
    const sent: [string, Record<string, unknown> | undefined][] = []
    const send = machineSend('machine-2', async (name, body) => sent.push([name, body]) > 0)
    await send('account/code', { code: 'one-time-code' })
    await send('account/cancel')
    await send('account/renew', { account: 'work' })
    await send('account/add', { agent: 'codex', method: 'device' })
    await send('account/renew', { account: 'work', method: 'copilot' })
    await send('account/setupToken', { folder: 'ci', replace: true })
    expect(sent).toEqual([
      ['machines/code', { machine: 'machine-2', code: 'one-time-code' }],
      ['machines/cancel', { machine: 'machine-2' }],
      ['machines/login', { machine: 'machine-2', account: 'work' }],
      ['machines/login', { machine: 'machine-2', agent: 'codex', method: 'device' }],
      ['machines/login', { machine: 'machine-2', account: 'work', method: 'copilot' }],
      ['machines/setupToken', { machine: 'machine-2', folder: 'ci', replace: true }],
    ])
  })
})

/** The commands that sign an account in, or hand it a secret, as a string of the code; comments name them in backticks. */
const SIGNING = /(['"])(?:account\/(?:add|renew|token|setupToken|api|key|cloud)|machines\/(?:login|token|setupToken|key|sharedKey|sharedToken|account\/key))\1/

const source = fileURLToPath(new URL('..', import.meta.url))

function files(folder: string): string[] {
  return readdirSync(folder).flatMap((name) => {
    const path = join(folder, name)
    if (statSync(path).isDirectory()) return name === 'live' ? [] : files(path)
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : []
  })
}

describe('one way to sign in (BTN-2599)', () => {
  it('only the sign-in window sends a command that signs an account in', () => {
    const outside = files(source)
      .map((path) => relative(source, path).split(sep).join('/'))
      .filter((path) => !path.startsWith('signin/') && SIGNING.test(readFileSync(join(source, path), 'utf8')))
    expect(outside).toEqual([])
  })
})
