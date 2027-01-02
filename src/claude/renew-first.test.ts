import { execFile } from 'node:child_process'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import type { AccountHome } from '../account/homes.js'
import type { AgentEntry } from '../sessions/agents.js'
import { FolderCalls, type CallOptions, type CallOutput } from './calls.js'
import { ClaudeCli } from './cli.js'

// Only a launch itself runs a process here; the folder's short calls are `Recorded`.
vi.mock('node:child_process', async (original) => ({ ...(await original<object>()), execFile: vi.fn() }))

const HOUR = 3_600_000
const RETRY = { everyMs: 5, forMs: 2_000 }

const credentials = (expiresAt: number) =>
  JSON.stringify({ claudeAiOauth: { accessToken: 'fake-a', refreshToken: 'fake-r', expiresAt, refreshTokenExpiresAt: Date.now() + 500 * HOUR } })

async function folder(expiresAt: number, settings?: object) {
  const dir = await mkdtemp(join(tmpdir(), 'even-keel-renew-first-'))
  await writeFile(join(dir, '.credentials.json'), credentials(expiresAt))
  if (settings !== undefined) await writeFile(join(dir, 'settings.json'), JSON.stringify(settings))
  return { key: 'work', dir, global: false, agent: 'claude' } satisfies AccountHome
}

/**
 * Runs no process: notes the command each launch would run. As on a folder that has been used, only a `-p` call renews
 * the tokens, and only from its `renewsFrom`-th one on.
 */
class Recorded extends FolderCalls {
  readonly ran: string[] = []
  readonly renewals: { args: string[]; cwd: string | undefined }[] = []
  private asked = 0
  constructor(private readonly renewsFrom: number, private readonly onAsked: () => void = () => {}) {
    super()
  }
  override async run(dir: string, _file: string, args: string[], { around, cwd }: CallOptions): Promise<CallOutput> {
    const launch = async (_extra: string[], instead?: string[], insteadCwd?: string) => {
      const command = instead ?? args
      this.ran.push(command[0] === '-p' ? command[1]! : command[0]!)
      if (command[0] !== '-p') return
      if (command[1] === '/context') this.renewals.push({ args: command, cwd: instead === undefined ? cwd : insteadCwd })
      if (++this.asked >= this.renewsFrom) await writeFile(join(dir, '.credentials.json'), credentials(Date.now() + 8 * HOUR))
      this.onAsked()
    }
    if (around === undefined) await launch([])
    else await around(launch)
    return { stdout: '[]', stderr: '' }
  }
}

const AT_ONCE = 1
const NEVER = Number.POSITIVE_INFINITY

const cliWith = (calls: FolderCalls, env: NodeJS.ProcessEnv = {}, retry = RETRY) =>
  new ClaudeCli(() => 'claude', 30_000, () => env, calls, undefined, undefined, { renewCwd: '/state', retry })

// EKR-268: `claude agents` and `claude --bg` end without waiting for a renewal's answer, and the sign-in is lost.
describe('a folder whose access token has expired', () => {
  it('renews with a call that waits for the answer before the listing, a priority one too', async () => {
    for (const priority of [false, true]) {
      const calls = new Recorded(AT_ONCE)
      await cliWith(calls).agents(await folder(Date.now() - HOUR), priority)
      expect(calls.ran).toEqual(['/context', 'agents'])
    }
  })

  // EKR-278: `auth status` sends no renewal in a folder that has been used, and `/usage` is limited to one poll in 5 minutes.
  it('renews with a local command that asks for no usage, in a folder of its own', async () => {
    const calls = new Recorded(AT_ONCE)
    await cliWith(calls).agents(await folder(Date.now() - HOUR))
    expect(calls.renewals).toEqual([{ args: ['-p', '/context', '--output-format', 'json', '--no-session-persistence', '--strict-mcp-config'], cwd: '/state' }])
  })

  it.each([
    ['the poll first', true],
    ['the listing first', false],
  ])('asks /usage once a renewal, %s', async (_name, pollFirst) => {
    const calls = new Recorded(AT_ONCE)
    const cli = cliWith(calls)
    const home = await folder(Date.now() - HOUR)
    const order = [() => cli.usage(home, '/state'), () => cli.agents(home)]
    for (const each of pollFirst ? order : order.reverse()) await each()
    expect(calls.ran.filter((command) => command === '/usage')).toHaveLength(1)
    expect(calls.ran.filter((command) => command === '/context').length).toBeLessThanOrEqual(1)
  })

  it('does not list when the renewal did not happen', async () => {
    const calls = new Recorded(NEVER)
    await expect(cliWith(calls).agents(await folder(Date.now() - HOUR))).rejects.toThrow('due for renewal')
    expect(calls.ran).toEqual(['/context'])
  })

  it('does not launch a session when the renewal never happens', async () => {
    // The clock moves only with a try: how many fit into `forMs` does not depend on the machine's speed.
    vi.useFakeTimers({ toFake: ['Date'] })
    onTestFinished(() => void vi.useRealTimers())
    const calls = new Recorded(NEVER, () => vi.setSystemTime(Date.now() + 20))
    const home = await folder(Date.now() - HOUR)
    await expect(cliWith(calls, {}, { everyMs: 5, forMs: 30 }).launch(home, 'ABC-1', home.dir, 'go', null)).rejects.toMatchObject({
      notice: { code: 'claude.startFailed', detail: expect.stringContaining('due for renewal') },
    })
    expect(calls.ran).toEqual(['/context', '/context'])
  })

  it('launches once a later renewal goes through', async () => {
    vi.mocked(execFile).mockImplementation((...args: unknown[]) => {
      ;(args.at(-1) as (error: null, stdout: string, stderr: string) => void)(null, '', '')
      return {} as ReturnType<typeof execFile>
    })
    const calls = new Recorded(3)
    const cli = cliWith(calls)
    const home = await folder(Date.now() - HOUR)
    const started: AgentEntry = { id: 'job-1', sessionId: 'session-1', name: 'ABC-1', cwd: home.dir, kind: 'bg', startedAt: Date.now() }
    vi.spyOn(cli, 'agents').mockResolvedValue([started])
    await expect(cli.launch(home, 'ABC-1', home.dir, 'go', null)).resolves.toMatchObject({ sessionId: 'session-1' })
    expect(calls.ran).toEqual(['/context', '/context', '/context'])
    expect(vi.mocked(execFile)).toHaveBeenCalledOnce()
  })

  it('tries the renewal again for a listing the chain waits on', async () => {
    const calls = new Recorded(3)
    await cliWith(calls).stop(await folder(Date.now() - HOUR), 'job-1', 'session-1')
    expect(calls.ran).toEqual(['/context', '/context', '/context', 'agents'])
  })

  it.each([
    ['a long-lived token', { env: { CLAUDE_CODE_OAUTH_TOKEN: 'fake' } }],
    ['an API key', { env: { ANTHROPIC_API_KEY: 'fake' } }],
    ['a key helper', { apiKeyHelper: 'fake' }],
  ])('leaves a folder on %s as it is', async (_name, settings) => {
    const calls = new Recorded(NEVER)
    await cliWith(calls).agents(await folder(Date.now() - HOUR, settings))
    expect(calls.ran).toEqual(['agents'])
  })
})

it('lists at once while the access token is good', async () => {
  const calls = new Recorded(NEVER)
  await cliWith(calls).agents(await folder(Date.now() + HOUR))
  expect(calls.ran).toEqual(['agents'])
})
