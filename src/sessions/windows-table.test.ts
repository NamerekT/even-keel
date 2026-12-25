import { spawn } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { parseWindowsTable, windowsTable } from './windows-table.js'

describe('parseWindowsTable', () => {
  it('reads a process, its creation time and its marks from a line, a name with spaces too', () => {
    const text = '4\t0\t\tSystem\r\n812\t44\t1782000000123\tnode.exe\tCLAUDE_CODE_SESSION_ID=abc\tEVEN_KEEL_TASK=p/ABC-1\r\n90\t4\t1782000000001\tMy App.exe\r\n\r\n'
    expect(parseWindowsTable(text)).toEqual([
      { pid: 4, ppid: 0, command: 'System', env: [] },
      { pid: 812, ppid: 44, startedAt: 1782000000123, command: 'node.exe', env: ['CLAUDE_CODE_SESSION_ID=abc', 'EVEN_KEEL_TASK=p/ABC-1'] },
      { pid: 90, ppid: 4, startedAt: 1782000000001, command: 'My App.exe', env: [] },
    ])
  })
})

describe.runIf(process.platform === 'win32')('windowsTable', { timeout: 60_000 }, () => {
  it("reads the mark from a live process's environment and none of its other variables", async () => {
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
      stdio: 'ignore',
      windowsHide: true,
      env: { ...process.env, CLAUDE_CODE_SESSION_ID: 'windows-table-test', OTHER_VALUE: 'not-printed' },
    })
    try {
      const rows = await windowsTable(['CLAUDE_CODE_SESSION_ID'])
      expect(rows.find(({ pid }) => pid === child.pid)).toMatchObject({ ppid: process.pid, command: 'node.exe', env: ['CLAUDE_CODE_SESSION_ID=windows-table-test'] })
      expect(JSON.stringify(rows)).not.toContain('not-printed')
    } finally {
      child.kill('SIGKILL')
    }
  })
})
