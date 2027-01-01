import { describe, expect, it, vi } from 'vitest'
import type { AgentEntry } from './agents.js'
import { busyPaths, folderProcesses, type FolderProcess, type FolderProcessesDeps } from './folder-processes.js'

const FOLDER = 'C:\\repo\\.claude\\worktrees\\abc-1'
const ESBUILD = `${FOLDER}\\node_modules\\@esbuild\\win32-x64\\esbuild.exe`
const NODE = 'C:\\Program Files\\nodejs\\node.exe'

const row = (pid: number, ppid: number, command: string, rest: Partial<FolderProcess> = {}): FolderProcess => ({ pid, ppid, command, ...rest })

const session = (cwd: string, rest: Partial<AgentEntry> = {}): AgentEntry => ({ sessionId: 's', id: 'a', cwd, kind: 'background', startedAt: 0, ...rest })

function folder(table: FolderProcess[], deps: Partial<FolderProcessesDeps> = {}) {
  const kill = vi.fn(async () => {})
  const log = vi.fn()
  const built = folderProcesses({
    folder: FOLDER,
    task: 'ABC-1',
    agents: () => [],
    scan: async () => table,
    holdersOf: async () => [],
    kill,
    log,
    platform: 'win32',
    self: 999,
    now: () => 3 * 60_000,
    ...deps,
  })!
  return { ...built, kill, log }
}

const killed = (kill: ReturnType<typeof folder>['kill']) => (kill.mock.calls as unknown as [{ pid: number }[]][]).flatMap(([processes]) => processes.map(({ pid }) => pid))

describe('folderProcesses: clearing the folder before the commands', () => {
  it('ends the processes whose program lies in the folder with what they started, and logs each', async () => {
    const table = [
      row(10, 1, 'node.exe', { exe: NODE, startedAt: 0 }),
      row(11, 10, 'esbuild.exe', { exe: ESBUILD, startedAt: 0 }),
      row(12, 11, 'cmd.exe', { exe: 'C:\\Windows\\System32\\cmd.exe', startedAt: 10 }),
    ]
    const { clear, kill, log } = folder(table)
    await clear()
    expect(killed(kill)).toEqual([11, 12])
    expect(log.mock.calls[0]![0]).toBe(`setup: ABC-1: killed the process 11 (esbuild.exe) left running from the folder ${FOLDER}, alive 3 min`)
  })

  it('finds the program however its path is spelled', async () => {
    const { clear, kill } = folder([row(11, 1, 'esbuild.exe', { exe: ESBUILD.toUpperCase() })], { folder: FOLDER.replaceAll('\\', '/') })
    await clear()
    expect(killed(kill)).toEqual([11])
  })

  it('leaves a process that only names the folder, and one of a folder whose name starts alike', async () => {
    const table = [
      row(20, 1, 'Code.exe', { exe: 'C:\\Programs\\Code.exe', line: `Code.exe ${FOLDER}` }),
      row(21, 1, 'esbuild.exe', { exe: `${FOLDER}0\\node_modules\\esbuild.exe` }),
    ]
    const { clear, kill } = folder(table)
    await clear()
    expect(kill).not.toHaveBeenCalled()
  })

  it('never takes the service, what is above it, or a live session of another folder with what it runs', async () => {
    const table = [
      row(5, 1, 'node.exe', { exe: ESBUILD }),
      row(6, 5, 'node.exe', { exe: NODE }),
      row(30, 1, 'claude.exe', { exe: NODE }),
      row(31, 30, 'esbuild.exe', { exe: ESBUILD }),
    ]
    const { clear, kill } = folder(table, { self: 6, agents: () => [session('C:\\other', { pid: 30 })] })
    await clear()
    expect(kill).not.toHaveBeenCalled()
  })

  it.each([
    ['a session with a process', { pid: 30 }],
    ['a session at rest between turns', { resting: true }],
  ])('touches nothing while %s works in the folder', async (_name, live) => {
    const { clear, kill } = folder([row(11, 1, 'esbuild.exe', { exe: ESBUILD })], { agents: () => [session(`${FOLDER}\\web`, live)] })
    await clear()
    expect(kill).not.toHaveBeenCalled()
  })

  it('takes a folder whose session is gone', async () => {
    const { clear, kill } = folder([row(11, 1, 'esbuild.exe', { exe: ESBUILD })], { agents: () => [session(FOLDER)] })
    await clear()
    expect(killed(kill)).toEqual([11])
  })

  it('touches nothing before the sessions have been read', async () => {
    const { clear, kill } = folder([row(11, 1, 'esbuild.exe', { exe: ESBUILD })], { agents: () => null })
    await clear()
    expect(kill).not.toHaveBeenCalled()
  })

  it('logs a listing that fails and lets the commands run', async () => {
    const { clear, log } = folder([], { scan: async () => { throw new Error('timed out') } })
    await clear()
    expect(log).toHaveBeenCalledWith('setup: ABC-1: looking for processes left running from the folder failed: timed out')
  })

  it('is nothing but on Windows: a running program holds no file elsewhere', () => {
    expect(folderProcesses({ folder: '/repo/abc-1', task: 'ABC-1', agents: () => [], platform: 'linux' })).toBeUndefined()
  })
})

// As npm printed it for a busy esbuild.exe.
const NPM_EPERM = [
  'npm error code EPERM',
  'npm error syscall unlink',
  `npm error path ${ESBUILD}`,
  'npm error errno -4048',
  `npm error [Error: EPERM: operation not permitted, unlink '${ESBUILD}'] {`,
  `npm error   path: '${ESBUILD.replaceAll('\\', '\\\\')}'`,
  'npm error A complete log of this run can be found in: C:\\npm-cache\\_logs\\debug-0.log',
].join('\n')

describe('busyPaths', () => {
  it('names each busy file of the output once, however the output spells it', () => {
    expect(busyPaths(NPM_EPERM)).toEqual([ESBUILD])
  })

  it("reads Windows's own words", () => {
    expect(busyPaths("The process cannot access the file 'C:\\w\\a.dll' because it is being used by another process.")).toEqual(['C:\\w\\a.dll'])
  })

  it('is null when the command failed for something else', () => {
    expect(busyPaths("npm error code E404\nnpm error path 'C:\\w\\a'")).toBeNull()
  })
})

describe('folderProcesses: who holds a busy file', () => {
  const started = new Date(2027, 0, 1, 11, 2).getTime()
  const table = [
    row(40, 1, 'node.exe', { exe: NODE, startedAt: started, line: 'node server.js' }),
    row(41, 1, 'Code.exe', { line: `Code.exe "${FOLDER}"` }),
    row(42, 1, 'bash.exe', { line: `bash -c "cd ${FOLDER.replace('C:', '/c').replaceAll('\\', '/')} && sleep 9"` }),
    row(43, 1, 'Code.exe', { line: `Code.exe ${FOLDER}0` }),
  ]

  it('names the processes that have the file open, with when each started', async () => {
    const holdersOf = vi.fn(async () => [40])
    const { holders } = folder(table, { holdersOf })
    expect(await holders(NPM_EPERM)).toEqual({ by: 'file', names: ['node.exe (pid 40, 2027-01-01 11:02)'] })
    expect(holdersOf).toHaveBeenCalledWith([ESBUILD])
  })

  it('names those started with the folder when nobody has the file open', async () => {
    const { holders } = folder(table)
    expect(await holders(NPM_EPERM)).toEqual({ by: 'folder', names: ['Code.exe (pid 41)', 'bash.exe (pid 42)'] })
  })

  it('names nobody when the command failed for something else, without a listing', async () => {
    const scan = vi.fn(async () => table)
    const { holders } = folder(table, { scan })
    expect(await holders('npm error code E404')).toBeNull()
    expect(scan).not.toHaveBeenCalled()
  })

  it('names nobody when the lookup fails, and logs why', async () => {
    const { holders, log } = folder(table, { holdersOf: async () => { throw new Error('Restart Manager error 5') } })
    expect(await holders(NPM_EPERM)).toBeNull()
    expect(log).toHaveBeenCalledWith('setup: ABC-1: who holds the busy files could not be looked up: Restart Manager error 5')
  })
})
