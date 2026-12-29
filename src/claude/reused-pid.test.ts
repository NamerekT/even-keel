import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AccountHome } from '../account/homes.js'
import { ClaudeCli, liveRecords } from './cli.js'

vi.mock('node:child_process', () => ({ execFile: vi.fn(), spawn: vi.fn(), spawnSync: vi.fn() }))

// Windows gives a user no creation time of a service's process through `Get-Process`, only through `Win32_Process`.
const recordedAt = 1_790_000_000_000
const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
let home: AccountHome
let createdAt: number
let calls: string[]

beforeEach(async () => {
  Object.defineProperty(process, 'platform', { value: 'win32' })
  await mkdir('.temp', { recursive: true })
  const dir = await mkdtemp(resolve('.temp', 'reused-pid-'))
  home = { key: 'global', dir, global: true, agent: 'claude' }
  // This process stands for the service that took the session's pid: the pid must be a live one.
  createdAt = recordedAt + 6 * 60_000
  calls = []
  await mkdir(join(dir, 'sessions'))
  await writeFile(join(dir, 'sessions', `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: 'session-1', startedAt: recordedAt }))
  vi.mocked(execFile).mockImplementation((...args: unknown[]) => {
    const command = (args[1] as string[]).at(-1)!
    calls.push(command)
    const stdout = !command.includes('Win32_Process') ? '' : command.includes('-Filter') ? `${createdAt}` : `${process.pid} ${createdAt}`
    const callback = args.at(-1) as (error: null, result: { stdout: string; stderr: string }) => void
    callback(null, { stdout, stderr: '' })
    return {} as ReturnType<typeof execFile>
  })
})
afterEach(async () => {
  Object.defineProperty(process, 'platform', platform)
  vi.restoreAllMocks()
  await rm(home.dir, { recursive: true, force: true })
})

describe('a session pid taken by a Windows service after a reboot', () => {
  it('does not keep the record of the dead session alive', async () => {
    expect(await liveRecords(home)).toEqual([])
  })

  it('is left alone by a stop: neither the CLI nor the process is touched', async () => {
    const cli = new ClaudeCli(() => 'claude', 1000, () => ({}))
    vi.spyOn(cli, 'agents').mockResolvedValue([
      { id: 'job-1', sessionId: 'session-1', name: 'ABC-1', cwd: home.dir, kind: 'bg', startedAt: recordedAt, state: 'working', pid: process.pid, processStartedAt: recordedAt },
    ])
    await cli.stop(home, 'job-1', 'session-1')
    expect(calls).toHaveLength(1)
    expect(calls[0]).toContain('Win32_Process')
  })
})
