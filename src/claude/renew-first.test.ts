import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { AccountHome } from '../account/homes.js'
import { FolderCalls, type CallOptions, type CallOutput } from './calls.js'
import { ClaudeCli } from './cli.js'

const HOUR = 3_600_000

const credentials = (expiresAt: number) =>
  JSON.stringify({ claudeAiOauth: { accessToken: 'fake-a', refreshToken: 'fake-r', expiresAt, refreshTokenExpiresAt: Date.now() + 500 * HOUR } })

async function folder(expiresAt: number, settings?: object) {
  const dir = await mkdtemp(join(tmpdir(), 'even-keel-renew-first-'))
  await writeFile(join(dir, '.credentials.json'), credentials(expiresAt))
  if (settings !== undefined) await writeFile(join(dir, 'settings.json'), JSON.stringify(settings))
  return { key: 'work', dir, global: false, agent: 'claude' } satisfies AccountHome
}

/** Runs no process: notes the command each launch would run; `auth status` renews the folder's tokens when `renews`. */
class Recorded extends FolderCalls {
  readonly ran: string[] = []
  constructor(private readonly renews: boolean) {
    super()
  }
  override async run(dir: string, _file: string, args: string[], { around }: CallOptions): Promise<CallOutput> {
    const launch = async (_extra: string[], instead?: string[]) => {
      const command = instead ?? args
      this.ran.push(command[0]!)
      if (command[0] === 'auth' && this.renews) await writeFile(join(dir, '.credentials.json'), credentials(Date.now() + 8 * HOUR))
    }
    if (around === undefined) await launch([])
    else await around(launch)
    return { stdout: '[]', stderr: '' }
  }
}

const cliWith = (calls: FolderCalls, env: NodeJS.ProcessEnv = {}) => new ClaudeCli(() => 'claude', 30_000, () => env, calls)

// EKR-268: `claude agents` and `claude --bg` end without waiting for a renewal's answer, and the sign-in is lost.
describe('a folder whose access token has expired', () => {
  it('renews with a call that waits for the answer before the listing, a priority one too', async () => {
    for (const priority of [false, true]) {
      const calls = new Recorded(true)
      await cliWith(calls).agents(await folder(Date.now() - HOUR), priority)
      expect(calls.ran).toEqual(['auth', 'agents'])
    }
  })

  it('does not list when the renewal did not happen', async () => {
    const calls = new Recorded(false)
    await expect(cliWith(calls).agents(await folder(Date.now() - HOUR))).rejects.toThrow('due for renewal')
    expect(calls.ran).toEqual(['auth'])
  })

  it('does not launch a session when the renewal did not happen', async () => {
    const calls = new Recorded(false)
    const home = await folder(Date.now() - HOUR)
    await expect(cliWith(calls).launch(home, 'ABC-1', home.dir, 'go', null)).rejects.toMatchObject({ notice: { code: 'claude.startFailed' } })
    expect(calls.ran).toEqual(['auth'])
  })

  it.each([
    ['a long-lived token', { env: { CLAUDE_CODE_OAUTH_TOKEN: 'fake' } }],
    ['an API key', { env: { ANTHROPIC_API_KEY: 'fake' } }],
    ['a key helper', { apiKeyHelper: 'fake' }],
  ])('leaves a folder on %s as it is', async (_name, settings) => {
    const calls = new Recorded(false)
    await cliWith(calls).agents(await folder(Date.now() - HOUR, settings))
    expect(calls.ran).toEqual(['agents'])
  })
})

it('lists at once while the access token is good', async () => {
  const calls = new Recorded(false)
  await cliWith(calls).agents(await folder(Date.now() + HOUR))
  expect(calls.ran).toEqual(['agents'])
})
