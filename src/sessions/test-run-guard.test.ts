import { describe, expect, it } from 'vitest'
import type { FeedLine, RunningCommand } from './feed.js'
import { testRunGuard, type TestRunGuardDeps } from './test-run-guard.js'

const SINCE = '2026-01-01T12:00:00.000Z'
const VITEST = 'node /abc/node_modules/.bin/vitest run'
const SHELL = "/bin/bash -c eval 'npm test; sleep 600'"

interface Background { command: string; cwd?: string; id?: string }

function rig(background: Background[], processes: Record<string, string[]> | 'fails' = { b1: [SHELL, 'npm test', VITEST] }, over: Partial<TestRunGuardDeps> = {}) {
  const asked: { listed: string[][]; feeds: number } = { listed: [], feeds: 0 }
  const lines: FeedLine[] = background.map(({ command }, index) => ({ at: SINCE, kind: 'tool', text: 'Bash', tool: `toolu_${index + 1}`, detail: command }))
  const commands: RunningCommand[] = background.map(({ cwd = '/abc', id }, index) => ({ tool: `toolu_${index + 1}`, background: id ?? `b${index + 1}`, cwd }))
  const guard = testRunGuard({
    pid: (sessionId) => (sessionId === 's1' ? 42 : undefined),
    feed: async () => ((asked.feeds += 1), { lines, commands }),
    scripts: async (folder) => (/^(\/abc|D:\\abc)(.web)?$/i.test(folder) ? { test: 'vitest run', typecheck: 'tsc --noEmit' } : {}),
    processes: async (_session, ids) => {
      asked.listed.push([...ids])
      if (processes === 'fails') throw new Error('the processes cannot be listed')
      return new Map(Object.entries(processes))
    },
    platform: 'linux',
    log: () => {},
    ...over,
  })
  return { ask: (command: string, cwd = '/abc', sessionId = 's1') => guard(sessionId, command, cwd), asked }
}

describe('testRunGuard (BTN-2423)', () => {
  it.each([
    ['the same command', 'npm test', { command: 'npm test' }, false],
    ['after the types in one chain', 'npm run typecheck 2>&1 | tail -3 && npm test', { command: 'npm test 2>&1 | tail -25' }, true],
    ['another spelling of the run', 'npx vitest run', { command: 'npm run typecheck; npm test > log 2>&1' }, false],
    ['the folder named by a cd', 'cd /abc && npm test', { command: 'npm test' }, false],
    ['both in the folder by a cd', 'npm test', { command: 'cd ../abc; npm test', cwd: '/other' }, false],
  ])('refuses the second full run: %s', async (_name, command, first, others) => {
    const { ask, asked } = rig([first])
    expect(await ask(command)).toEqual({ id: 'b1', since: SINCE, others })
    expect(asked.listed).toEqual([['b1']])
  })

  it.each([
    ['one file beside a full run', 'npx vitest run src/a.test.ts', { command: 'npm test' }, '/abc'],
    ['the types beside a full run', 'npm run typecheck', { command: 'npm test' }, '/abc'],
    ['a full run beside one file', 'npm test', { command: 'npx vitest run src/a.test.ts' }, '/abc'],
    ['another folder', 'npm test', { command: 'npm test' }, '/abc/web'],
    ['another folder by a cd', 'cd web && npm test', { command: 'npm test' }, '/abc'],
    ['the first in another folder by a cd', 'npm test', { command: 'cd web && npm test' }, '/abc'],
    ['the first in a folder nobody can tell', 'npm test', { command: 'cd "$DIR" && npm test' }, '/abc'],
    ['the words in quotes', 'git commit -m "npm test"', { command: 'npm test' }, '/abc'],
    ['the words in a heredoc', "cat > a.md <<'EOF'\nnpm test\nEOF", { command: 'npm test' }, '/abc'],
    ['the words of the first in quotes', 'npm test', { command: 'echo "npm test"' }, '/abc'],
    ['another runner', 'npm test', { command: 'pytest' }, '/abc'],
  ])('lets through, the processes not even listed: %s', async (_name, command, first, cwd) => {
    const { ask, asked } = rig([first])
    expect(await ask(command, cwd)).toBeNull()
    expect(asked.listed).toEqual([])
  })

  it('lets through once the first has ended or was stopped: the transcript has no such command', async () => {
    expect(await rig([]).ask('npm test')).toBeNull()
  })

  it.each([
    ['it fell without a notice, or its processes are unclear', {}],
    ['its tests are over and something else of it runs', { b1: [SHELL, 'sleep 600'] }],
    ['a part of the tests runs now', { b1: [SHELL, 'node /abc/node_modules/.bin/vitest run src/a.test.ts'] }],
  ])('lets through by the processes: %s', async (_name, processes) => {
    expect(await rig([{ command: 'npm test; sleep 600' }], processes).ask('npm test')).toBeNull()
  })

  it('names the run that is alive of two', async () => {
    const { ask } = rig([{ command: 'npm test' }, { command: 'npm test' }], { b2: [VITEST] })
    expect(await ask('npm test')).toMatchObject({ id: 'b2' })
  })

  it("asks nothing for another session, and no transcript for a command without a full run", async () => {
    const { ask, asked } = rig([{ command: 'npm test' }])
    expect(await ask('npm test', '/abc', 's2')).toBeNull()
    expect(await ask('npm run typecheck')).toBeNull()
    expect(asked).toEqual({ listed: [], feeds: 0 })
  })

  it('lets through a session whose agent names no running commands or cannot have them stopped', async () => {
    expect(await rig([], {}, { feed: async () => ({ lines: [] }) }).ask('npm test')).toBeNull()
    expect(await rig([], {}, { feed: async () => undefined }).ask('npm test')).toBeNull()
    const copilot = { lines: [{ at: SINCE, kind: 'tool' as const, text: 'bash', tool: 'c1', detail: 'npm test' }], commands: [{ tool: 'c1', background: 'b1', cwd: '/abc', noStop: true as const }] }
    expect(await rig([], undefined, { feed: async () => copilot }).ask('npm test')).toBeNull()
  })

  it('fails when the processes cannot be listed, so the hook has no answer to refuse by', async () => {
    await expect(rig([{ command: 'npm test' }], 'fails').ask('npm test')).rejects.toThrow('cannot be listed')
  })

  it("reads Git Bash's spelling of a drive on Windows", async () => {
    const processes = { b1: ['"C:\\Program Files\\nodejs\\node.exe" "D:\\abc\\node_modules\\vitest\\vitest.mjs" run'] }
    const { ask } = rig([{ command: 'npm test', cwd: 'D:\\abc' }], processes, { platform: 'win32' })
    expect(await ask('cd /d/abc && npm test', 'C:\\Users')).toMatchObject({ id: 'b1' })
    expect(await ask('cd d:/abc/web && npm test', 'D:\\abc')).toBeNull()
  })
})
