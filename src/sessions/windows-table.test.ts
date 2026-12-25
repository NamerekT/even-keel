import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { describe, expect, it } from 'vitest'
import { killOrphans, SESSION_MARKS } from './orphans.js'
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

  it('finds a script Git Bash started with the sleep in it, and ends both before its next step (BTN-2471)', async () => {
    const bash = join(execFileSync('git', ['--exec-path'], { encoding: 'utf8', windowsHide: true }).trim(), '../../../usr/bin/bash.exe')
    const dir = mkdtempSync(join(tmpdir(), 'windows-table-'))
    const mark = `windows-table-${process.pid}`
    const marked = async () => (await windowsTable(SESSION_MARKS)).filter(({ env }) => env?.includes(`CLAUDE_CODE_SESSION_ID=${mark}`))
    writeFileSync(join(dir, 'loop.sh'), '#!/bin/sh\n/usr/bin/sleep 120\necho next > next.txt\n/usr/bin/sleep 120\n')
    try {
      spawn(bash, ['-c', './loop.sh > /dev/null 2>&1 &'], { cwd: dir, stdio: 'ignore', windowsHide: true, env: { ...process.env, CLAUDE_CODE_SESSION_ID: mark } })
      await expect.poll(async () => (await marked()).map(({ command }) => command), { timeout: 30_000 }).toContain('sleep.exe')
      const found = await marked()
      // By name: a script started without a console gets a `conhost.exe`, which carries the mark too.
      expect(found.find(({ command }) => command === 'sleep.exe')?.ppid).toBe(found.find(({ command }) => command === 'sh.exe')?.pid)

      await killOrphans([mark], 'ABC-1', { log: () => {} })

      expect(await marked()).toEqual([])
      await delay(500)
      expect(existsSync(join(dir, 'next.txt'))).toBe(false)
    } finally {
      await killOrphans([mark], 'ABC-1', { log: () => {} })
      rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
    }
  })
})
