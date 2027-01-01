import { afterEach, describe, expect, it, vi } from 'vitest'
import { killOrphans, killStopped, livePids, markedEnv, markOf, orphansIn, parseDarwinTable, parseLinuxStat, TASK_MARK, taskMark, treesIn, turnEnv, type ProcessEnv } from './orphans.js'

const row = (pid: number, ppid: number, command: string, env?: string[]): ProcessEnv => ({ pid, ppid, command, ...(env === undefined ? {} : { env }) })

describe('markOf', () => {
  it("names the session of a Claude or Codex command's environment", () => {
    const ids = new Set(['session-1', 'thread-2'])
    expect(markOf(['PATH=/bin', 'CLAUDE_CODE_SESSION_ID=session-1'], ids)).toBe('session-1')
    expect(markOf(['CODEX_THREAD_ID=thread-2'], ids)).toBe('thread-2')
  })

  it('ignores a session of another task and a value under another name', () => {
    const ids = new Set(['session-1'])
    expect(markOf(['CLAUDE_CODE_SESSION_ID=session-9'], ids)).toBeUndefined()
    expect(markOf(['SOME_ID=session-1'], ids)).toBeUndefined()
  })

  it("names the task Even Keel marked an OpenCode or Copilot turn with, by the task's project too (BTN-1389)", () => {
    const ids = new Set([taskMark('project-1', 'ABC-1')])
    expect(markOf([`${TASK_MARK}=project-1/ABC-1`], ids)).toBe('project-1/ABC-1')
    expect(markOf([`${TASK_MARK}=project-2/ABC-1`], ids)).toBeUndefined()
  })
})

describe('markedEnv', () => {
  it("adds the task's mark to a turn's environment, and nothing without one", () => {
    expect(markedEnv({ PATH: '/bin' }, 'project-1/ABC-1')).toEqual({ PATH: '/bin', [TASK_MARK]: 'project-1/ABC-1' })
    expect(markedEnv({ PATH: '/bin', [TASK_MARK]: 'inherited' }, undefined)).toEqual({ PATH: '/bin' })
  })

  it("puts the start's own variables on top, the launch key of ek-secret (BTN-2077)", () => {
    expect(turnEnv({ PATH: '/bin', A: 'old' }, { mark: 'project-1/ABC-1', env: { A: 'new', B: 'b' } })).toEqual({ PATH: '/bin', A: 'new', B: 'b', [TASK_MARK]: 'project-1/ABC-1' })
    expect(turnEnv({ PATH: '/bin' }, {})).toEqual({ PATH: '/bin' })
  })
})

describe('orphansIn', () => {
  it("takes the marked processes and their unmarked children, the way Chrome drops a parent's environment", () => {
    const table = [
      row(1, 0, 'init', []),
      row(10, 1, 'node', ['CLAUDE_CODE_SESSION_ID=gone']),
      row(11, 10, 'chrome'),
      row(12, 11, 'chrome'),
      row(20, 1, 'node', ['CLAUDE_CODE_SESSION_ID=other']),
      row(21, 20, 'chrome'),
    ]
    expect(orphansIn(table, new Set(['gone']), 999)).toEqual([
      { pid: 10, command: 'node', session: 'gone' },
      { pid: 11, command: 'chrome', session: 'gone' },
      { pid: 12, command: 'chrome', session: 'gone' },
    ])
  })

  it('never takes the service itself or the processes it runs under', () => {
    const table = [
      row(5, 1, 'claude', ['CLAUDE_CODE_SESSION_ID=gone']),
      row(6, 5, 'node', ['CLAUDE_CODE_SESSION_ID=gone']),
      row(7, 6, 'git', ['CLAUDE_CODE_SESSION_ID=gone']),
    ]
    expect(orphansIn(table, new Set(['gone']), 6)).toEqual([{ pid: 7, command: 'git', session: 'gone' }])
  })

  it('takes a script of Git Bash whose parent is gone from the table, with all under it (BTN-2457)', () => {
    const table = [
      { ...row(30, 29, 'sh.exe', ['CLAUDE_CODE_SESSION_ID=gone']), startedAt: 100 },
      { ...row(31, 30, 'node.exe', ['CLAUDE_CODE_SESSION_ID=gone']), startedAt: 110 },
      { ...row(32, 31, 'node.exe', []), startedAt: 120 },
    ]
    expect(orphansIn(table, new Set(['gone']), 999).map(({ pid }) => pid)).toEqual([30, 31, 32])
  })

  it('names a script before what it runs, whatever their order in the listing (BTN-2471)', () => {
    const mark = ['CLAUDE_CODE_SESSION_ID=gone']
    const table = [row(12, 11, 'node.exe', mark), row(11, 30, 'sh.exe', mark), row(40, 1, 'vite', mark), row(30, 29, 'sh.exe', mark)]
    expect(orphansIn(table, new Set(['gone']), 999).map(({ pid }) => pid)).toEqual([40, 30, 11, 12])
  })

  it('leaves a process older than the marked one whose pid its dead parent had: Windows keeps old parent pids', () => {
    const table = [
      { ...row(30, 29, 'node.exe', ['CLAUDE_CODE_SESSION_ID=gone']), startedAt: 500 },
      { ...row(31, 30, 'explorer.exe', []), startedAt: 100 },
      { ...row(32, 30, 'esbuild.exe', []), startedAt: 600 },
    ]
    expect(orphansIn(table, new Set(['gone']), 999).map(({ pid }) => pid)).toEqual([30, 32])
  })

  it('never takes another live session, the daemon above it or what it runs, when a command of the gone one started that daemon', () => {
    const table = [
      row(40, 1, 'claude', ['CLAUDE_CODE_SESSION_ID=gone']),
      row(41, 40, 'claude', ['CLAUDE_CODE_SESSION_ID=gone']),
      row(42, 41, 'mcp-server', ['CLAUDE_CODE_SESSION_ID=gone']),
      row(43, 41, 'bash', ['CLAUDE_CODE_SESSION_ID=other']),
      row(50, 1, 'node', ['CLAUDE_CODE_SESSION_ID=gone']),
    ]
    expect(orphansIn(table, new Set(['gone']), 999, [41]).map(({ pid }) => pid)).toEqual([50])
  })
})

describe('treesIn', () => {
  it('takes the picked processes with all under them, each with what was picked', () => {
    const table = [row(10, 1, 'esbuild'), row(11, 10, 'sh'), row(12, 1, 'node')]
    expect(treesIn(table, ({ command }) => (command === 'esbuild' ? 'folder' : undefined), 999)).toEqual([
      { pid: 10, command: 'esbuild', session: 'folder' },
      { pid: 11, command: 'sh', session: 'folder' },
    ])
  })
})

describe('livePids', () => {
  it('gives the processes of the sessions Even Keel can stop, without those just stopped and a nested one-off run', () => {
    const agent = (sessionId: string, pid?: number, id?: string) => ({ sessionId, cwd: '/repo', kind: 'background', startedAt: 0, ...(pid === undefined ? {} : { pid }), ...(id === undefined ? {} : { id }) })
    expect(livePids([agent('gone', 1001, 'a'), agent('other', 1002, 'b'), agent('ended', undefined, 'c'), agent('nested', 1003)], ['gone'])).toEqual([1002])
  })
})

describe('the process listings', () => {
  it('reads the parent and the name from a Linux stat line whose name holds spaces and parentheses', () => {
    expect(parseLinuxStat('4242 (npm run (dev)) S 17 4242 17 0 -1')).toEqual({ ppid: 17, command: 'npm run (dev)' })
    expect(parseLinuxStat('garbage')).toBeUndefined()
  })

  it("splits macOS's `ps -E` lines into the command and its environment", () => {
    const text = '  301     1 /usr/local/bin/node server.js PATH=/usr/bin CLAUDE_CODE_SESSION_ID=abc\n    9     1 /sbin/launchd\n'
    expect(parseDarwinTable(text)).toEqual([
      { pid: 301, ppid: 1, command: 'node', env: ['PATH=/usr/bin', 'CLAUDE_CODE_SESSION_ID=abc'] },
      { pid: 9, ppid: 1, command: 'launchd', env: [] },
    ])
  })
})

describe('killOrphans', () => {
  const table = [row(10, 1, 'vite', ['CLAUDE_CODE_SESSION_ID=gone']), row(11, 10, 'esbuild')]

  it('kills the processes of the given sessions and logs each with how long it lived', async () => {
    const kill = vi.fn(async () => {})
    const log = vi.fn()
    await killOrphans(['gone'], 'ABC-1', { scan: async () => table, kill, log, startedAt: async (pid) => (pid === 10 ? 0 : undefined), now: () => 3 * 60_000 })
    expect(kill).toHaveBeenCalledWith([{ pid: 10, startedAt: 0 }, { pid: 11 }])
    expect(log.mock.calls.map(([line]) => line)).toEqual([
      'cleanup: ABC-1: killed the orphaned process 10 (vite) of the session gone, alive 3 min',
      'cleanup: ABC-1: killed the orphaned process 11 (esbuild) of the session gone',
    ])
  })

  it("logs a process found by its task's mark as the task's", async () => {
    const log = vi.fn()
    const marked = [row(30, 1, 'opencode', [`${TASK_MARK}=project-1/ABC-1`])]
    await killOrphans([taskMark('project-1', 'ABC-1')], 'ABC-1', { scan: async () => marked, kill: vi.fn(async () => {}), log, startedAt: async () => undefined })
    expect(log).toHaveBeenCalledWith('cleanup: ABC-1: killed the orphaned process 30 (opencode) of the task mark project-1/ABC-1')
  })

  it('does nothing without sessions, without a listing on this system or with nothing found', async () => {
    const kill = vi.fn(async () => {})
    const scan = vi.fn(async () => table)
    await killOrphans([], 'ABC-1', { scan, kill, log: vi.fn() })
    await killOrphans(['gone'], 'ABC-1', { scan: undefined, kill, log: vi.fn() })
    await killOrphans(['other'], 'ABC-1', { scan, kill, log: vi.fn() })
    expect(scan).toHaveBeenCalledTimes(1)
    expect(kill).not.toHaveBeenCalled()
  })

  it('looks again after a kill, for the step a script started meanwhile, and no more than three times (BTN-2471)', async () => {
    const step = (pid: number) => row(pid, 1, 'node', ['CLAUDE_CODE_SESSION_ID=gone'])
    const kill = vi.fn(async () => {})
    const looks = [[step(10)], [step(10), step(11)], []]
    const scan = vi.fn(async () => looks.shift() ?? [])
    await killOrphans(['gone'], 'ABC-1', { scan, kill, log: vi.fn(), startedAt: async () => undefined })
    expect(kill.mock.calls).toEqual([[[{ pid: 10 }]], [[{ pid: 11 }]]])

    let next = 100
    const endless = vi.fn(async () => [step(next++)])
    await killOrphans(['gone'], 'ABC-1', { scan: endless, kill, log: vi.fn(), startedAt: async () => undefined })
    expect(endless).toHaveBeenCalledTimes(3)
  })

  it('logs a failed listing and goes on', async () => {
    const log = vi.fn()
    await killOrphans(['gone'], 'ABC-1', { scan: async () => { throw new Error('ps: not found') }, kill: vi.fn(), log })
    expect(log).toHaveBeenCalledWith("cleanup: ABC-1: looking for its sessions' orphaned processes failed: ps: not found")
  })
})

describe('killStopped', () => {
  const table: ProcessEnv[] = [{ ...row(30, 29, 'node.exe', ['CLAUDE_CODE_SESSION_ID=gone']), startedAt: 60_000 }]
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
  const on = (value: string) => Object.defineProperty(process, 'platform', { value })
  afterEach(() => void Object.defineProperty(process, 'platform', platform))

  it("kills on Windows what a stopped session's scripts left, with the creation time the listing gave", async () => {
    on('win32')
    const kill = vi.fn(async () => {})
    const startedAt = vi.fn(async () => undefined)
    const log = vi.fn()
    await killStopped('gone', [], { scan: async () => table, kill, startedAt, log, now: () => 3 * 60_000 })
    expect(kill).toHaveBeenCalledWith([{ pid: 30, startedAt: 60_000 }])
    expect(startedAt).not.toHaveBeenCalled()
    expect(log).toHaveBeenCalledWith('sessions: gone: killed the orphaned process 30 (node.exe) of the session gone, alive 2 min')
  })

  it('leaves Linux and macOS to the tree listing the stop takes itself', async () => {
    on('linux')
    const scan = vi.fn(async () => table)
    await killStopped('gone', [], { scan, kill: vi.fn(), log: vi.fn() })
    expect(scan).not.toHaveBeenCalled()
  })
})
