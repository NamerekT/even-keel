import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AccountHome } from '../account/homes.js'
import type { AgentEntry } from '../sessions/agents.js'
import { withToolHint } from '../sessions/tool-hint.js'
import { ClaudeCli, type SessionExtras, sessionArgs } from './cli.js'

vi.mock('node:child_process', () => ({ execFile: vi.fn(), spawn: vi.fn() }))
let home: AccountHome

beforeEach(async () => {
  await mkdir('.temp', { recursive: true })
  const dir = await mkdtemp(resolve('.temp', 'resume-claude-'))
  home = { key: 'global', dir, global: true, agent: 'claude' }
})
afterEach(async () => { vi.restoreAllMocks(); await rm(home.dir, { recursive: true, force: true }) })

const plugin = { package: 'tasks@even-keel', dir: '/packages/tasks', name: 'tasks' }
const extras = { settings: '{}', mcp: [{ name: 'tasks', plugin: 'tasks', url: 'http://127.0.0.1:1/mcp/tasks' }], plugins: [plugin] }

async function resumedWith(job: Record<string, unknown> | null, given: SessionExtras = extras): Promise<{ args: string[]; log: string[] }> {
  const calls: string[][] = []
  vi.mocked(execFile).mockImplementation((...args: unknown[]) => {
    calls.push(args[1] as string[])
    const callback = args.at(-1) as (error: null, stdout: string, stderr: string) => void
    callback(null, '', '')
    return {} as ReturnType<typeof execFile>
  })
  const log: string[] = []
  const cli = new ClaudeCli(() => process.execPath, 1000, () => ({}), undefined, (line) => log.push(line))
  const found: AgentEntry = { id: 'job-1', sessionId: 'session-1', name: 'ABC-1', cwd: home.dir, kind: 'bg', startedAt: Date.now() }
  vi.spyOn(cli, 'agents').mockResolvedValue([found])
  if (job !== null) {
    await mkdir(join(home.dir, 'jobs', 'job-1'), { recursive: true })
    await writeFile(join(home.dir, 'jobs', 'job-1', 'state.json'), JSON.stringify(job))
  }
  await cli.resume(home, 'job-1', 'session-1', 'ABC-1', home.dir, 'continue', 'haiku', given)
  return { args: calls.at(-1)!, log }
}

describe('ClaudeCli.resume', () => {
  const flags = sessionArgs('ABC-1', 'haiku', extras)
  const hinted = withToolHint('continue')

  it('passes the session\'s flags for a job a dead daemon left working, which it resumes as a copy', async () => {
    const { args, log } = await resumedWith({ state: 'working', tempo: 'active', respawnFlags: flags.slice(1) })
    expect(args).toEqual([...flags, '--resume', 'session-1', hinted])
    expect(log).toContain("claude: ABC-1: resumes job-1 with the session's flags, its saved job is unsettled")
  })

  it('passes the session\'s flags for a settled job saved with another set', async () => {
    const { args } = await resumedWith({ state: 'done', tempo: 'idle', respawnFlags: ['--model', 'haiku'] })
    expect(args).toEqual([...flags, '--resume', 'session-1', hinted])
  })

  it('wakes a settled job saved with the session\'s flags in place, passing none', async () => {
    const { args, log } = await resumedWith({ state: 'done', tempo: 'idle', respawnFlags: flags.slice(1) })
    expect(args).toEqual(['--bg', '--resume', 'session-1', hinted])
    expect(log).toEqual([])
  })

  it('passes the flags as at a launch without a saved job', async () => {
    const { args } = await resumedWith(null)
    expect(args).toEqual([...flags, '--resume', 'session-1', hinted])
  })

  it('asks for missing MCP tools to be looked up on every resume of a session with packages, in place too', async () => {
    const { args } = await resumedWith({ state: 'done', tempo: 'idle', respawnFlags: flags.slice(1) })
    expect(args.at(-1)).toContain('ToolSearch')
  })

  it('leaves the message as it is for a session without packages', async () => {
    const { args } = await resumedWith(null, { settings: '{}' })
    expect(args.at(-1)).toBe('continue')
  })
})
