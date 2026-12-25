import { describe, expect, it } from 'vitest'
import { msysArguments, msysFailures, withMsys } from './msys-marks.js'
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

it('names a copy that did not answer', () => {
  expect(msysFailures(`4\t0\t\tSystem\r\nmsys-failed\t${COPY}\tno answer in 5 s\r\n${says(21, 900, 1)}`)).toEqual([`${COPY}: no answer in 5 s`])
})

it('asks only for the marks, in a line that needs no escaping', () => {
  const line = msysArguments(['CLAUDE_CODE_SESSION_ID', 'EVEN_KEEL_TASK'])
  expect(line).toContain("'^(CLAUDE_CODE_SESSION_ID|EVEN_KEEL_TASK)='")
  expect(line).not.toMatch(/[\\$]/)
})
