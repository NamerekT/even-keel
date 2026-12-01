import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { describe, expect, it } from 'vitest'
import { loginLogLine, loginTail, stopLogin } from './login-run.js'

const SPINNER = '\u001b[?25l\u001b[90m│\u001b[39m\n'
  + ['◐', '◓', '◑', '◒'].map((frame) => `\u001b[999D\u001b[J\u001b[35m${frame}\u001b[39m  Waiting for authorization...`).join('')

describe('the output of a sign-in in the log (BTN-1969)', () => {
  it('keeps one line of a spinner and hides the device code, tokens and URL queries', () => {
    const raw = '┌  Add credential\n│\n●  Go to: https://github.com/login/device?user_code=ABCD-1234\n│\n●  Enter code: ABCD-1234\n'
      + `token gho_${'a'.repeat(36)} saved\n${SPINNER}`
    const tail = loginTail(raw)
    expect(tail).toBe('┌  Add credential | │ | ●  Go to: https://github.com/login/device?… | │ | ●  Enter code: <code> | token <secret> saved | │ | ◒  Waiting for authorization...')
    expect(tail).not.toContain('ABCD-1234')
  })

  it('keeps only the last characters of a long output', () => {
    const raw = Array.from({ length: 200 }, (_, n) => `line ${n}`).join('\n')
    const tail = loginTail(raw)
    expect(tail.length).toBeLessThanOrEqual(801)
    expect(tail.endsWith('line 199')).toBe(true)
  })

  it('names the agent, the method, the start and why the sign-in ended', () => {
    const line = loginLogLine({ agent: 'opencode', method: 'copilot', startedAt: '2026-12-01T05:37:00.000Z' }, 'cancelled', '●  Enter code: WXYZ-9876\n')
    expect(line).toBe('login: opencode copilot started 2026-12-01T05:37:00.000Z cancelled; output: ●  Enter code: <code>')
  })

  it('says so when the CLI printed nothing', () => {
    expect(loginLogLine({ agent: 'claude', startedAt: '2026-12-01T05:37:00.000Z' }, 'timed out', '')).toBe('login: claude started 2026-12-01T05:37:00.000Z timed out; output: (none)')
  })
})

describe('stopping a sign-in CLI (BTN-1969)', () => {
  it('kills a CLI that ignores SIGTERM', async () => {
    const child = spawn(process.execPath, ['-e', "process.on('SIGTERM', () => {}); console.log('ready'); setInterval(() => {}, 1000)"], { stdio: 'pipe' })
    await once(child.stdout, 'data')
    const exited = once(child, 'exit')
    stopLogin(child, 200)
    await exited
    expect(child.exitCode !== null || child.signalCode !== null).toBe(true)
  }, 10_000)

  it('only asks a child without a pid to stop', () => {
    const calls: string[] = []
    const child = { pid: undefined, exitCode: null, signalCode: null, kill: () => calls.push('kill'), once: () => undefined }
    stopLogin(child, 200)
    expect(calls).toEqual(['kill'])
  })
})
