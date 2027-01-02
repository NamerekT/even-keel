import { execFileSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { msysArguments, msysFailures, msysPrint, MSYS_START, withMsys } from './msys-marks.js'
import { orphansIn, type ProcessEnv } from './orphans.js'

const COPY = 'C:\\Program Files\\Git\\usr\\bin'
const MARK = 'CLAUDE_CODE_SESSION_ID=gone'
const row = (pid: number, ppid: number, startedAt: number, command: string, env: string[] = []): ProcessEnv => ({ pid, ppid, startedAt, command, env })
const says = (pid: number, winpid: number, ppid: number, env: string[] = [], copy = COPY) =>
  [...env.map((line) => `environ:${line}`), `winpid:${winpid}`, `ppid:${ppid}`].map((line) => `msys\t${copy}\t/proc/${pid}/${line}`).join('\r\n') + '\r\n'

describe('withMsys', () => {
  it("gives a script of Git Bash the mark and the parent Windows does not show, so the script goes before what it runs (BTN-2471)", () => {
    const table = [row(400, 91, 120, 'sleep.exe'), row(500, 92, 110, 'node.exe', [MARK]), row(900, 90, 100, 'sh.exe'), row(4, 0, 1, 'System')]
    const text = says(21, 900, 1, [MARK]) + says(22, 400, 21, [MARK]) + says(23, 500, 21)
    const merged = withMsys(table, text)
    expect(merged).toEqual([row(400, 900, 120, 'sleep.exe', [MARK]), row(500, 900, 110, 'node.exe', [MARK]), row(900, 90, 100, 'sh.exe', [MARK]), row(4, 0, 1, 'System')])
    expect(orphansIn(merged, new Set(['gone']), 999).map(({ pid }) => pid)).toEqual([900, 400, 500])
  })

  it('keeps two copies apart: their own pids repeat', () => {
    const table = [row(900, 90, 100, 'sh.exe'), row(400, 91, 120, 'sleep.exe'), row(700, 92, 100, 'sh.exe')]
    const merged = withMsys(table, says(21, 900, 1, [MARK]) + says(21, 700, 1, [], 'D:\\msys64\\usr\\bin') + says(22, 400, 21, [], 'D:\\msys64\\usr\\bin'))
    expect(merged.map(({ pid, ppid, env }) => [pid, ppid, env])).toEqual([[900, 90, [MARK]], [400, 700, []], [700, 92, []]])
  })

  it("keeps the parent Windows names when the copy's is unknown, gone or younger than the child", () => {
    const table = [row(900, 90, 100, 'sh.exe'), row(400, 90, 120, 'sleep.exe'), row(600, 90, 500, 'node.exe'), row(401, 90, 130, 'sleep.exe')]
    const merged = withMsys(table, says(21, 900, 1) + says(22, 400, 77) + says(24, 600, 1) + says(25, 401, 24))
    expect(merged.map(({ ppid }) => ppid)).toEqual([90, 90, 90, 90])
  })

  it('leaves out a process that ended or began beside the listing, and lines of another kind', () => {
    const table = [row(900, 90, 100, 'sh.exe')]
    expect(withMsys(table, says(30, 12345, 1, [MARK]) + `msys\t${COPY}\t/proc/31/environ:${MARK}\r\nmsys\t${COPY}\tnoise\r\n`)).toEqual(table)
  })
})

describe('msysFailures', () => {
  const failed = (said: string, copy = COPY) => `4\t0\t\tSystem\r\n${said}msys-failed\t${copy}\tno answer in 5 s\r\n`
  const line = (text: string, copy = COPY) => `msys\t${copy}\t${text}\r\n`

  it('says that a copy whose bash printed nothing did not reach its first command', () => {
    expect(msysFailures(failed(''))).toEqual([`${COPY}: no answer in 5 s; nothing read, bash did not reach its first command`])
  })

  it('names the last file read of the parents and pids, of the failed copy only', () => {
    const other = line('/proc/7/winpid:1', 'D:\\msys64\\usr\\bin')
    const said = line('msys-stage ids') + line('/proc/21/winpid:900') + line('/proc/21/ppid:1') + other
    expect(msysFailures(failed(said))).toEqual([`${COPY}: no answer in 5 s; stopped at the parents and pids, 2 lines read, the last from /proc/21/ppid`])
  })

  it('names the last mark read and never its value', () => {
    const said = line('msys-stage ids') + line('/proc/21/winpid:900') + line('msys-stage marks') + line(`/proc/55/environ:${MARK}`)
    expect(msysFailures(failed(said))).toEqual([`${COPY}: no answer in 5 s; stopped at the marks, 1 line read, the last from /proc/55/environ`])
    expect(msysFailures(failed(line('msys-stage marks')))).toEqual([`${COPY}: no answer in 5 s; stopped at the marks, none read`])
  })

  it('leaves a copy that did not start with its own reason', () => {
    expect(msysFailures(`msys-failed\t${COPY}\tAccess is denied\r\n`)).toEqual([`${COPY}: Access is denied`])
  })
})

it('asks for the parents and pids before the marks, each line at once, in a line that needs no escaping', () => {
  const line = msysArguments(['CLAUDE_CODE_SESSION_ID', 'EVEN_KEEL_TASK'])
  expect(line).toContain("'^(CLAUDE_CODE_SESSION_ID|EVEN_KEEL_TASK)='")
  expect(line.indexOf('winpid')).toBeLessThan(line.indexOf('environ'))
  expect(line.match(/--line-buffered/g)).toHaveLength(2)
  expect(line).not.toMatch(/[\\$]/)
})

describe.runIf(process.platform === 'win32')('msysPrint', { timeout: 60_000 }, () => {
  it('keeps the whole lines a copy printed before it stopped answering (BTN-2802)', () => {
    const bash = join(execFileSync('git', ['--exec-path'], { encoding: 'utf8', windowsHide: true }).trim(), '../../../usr/bin/bash.exe')
    const script = `$list = @(New-Object PSObject -Property @{ ExecutablePath = $env:TEST_BASH })
$msysArguments = $env:TEST_ARGUMENTS
${MSYS_START}
${msysPrint(2000)}`
    const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
      env: { ...process.env, TEST_BASH: bash, TEST_ARGUMENTS: '--noprofile --norc -c "echo /proc/1/winpid:900; printf half; /usr/bin/sleep 4"' },
    })
    const copy = dirname(bash)
    expect(out.split(/\r?\n/).filter((text) => text !== '')).toEqual([`msys\t${copy}\t/proc/1/winpid:900`, `msys-failed\t${copy}\tno answer in 2 s`])
  })
})
