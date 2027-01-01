import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SessionStart } from '../agent/contract.js'
import { runGit } from '../git/run.js'
import { runCliCheck } from './run.js'

const adapter = vi.hoisted(() => ({ setup: vi.fn() }))
vi.mock('../agent/adapters.js', () => ({ AGENTS: { claude: { title: 'Claude Code', ...adapter } } }))

let root: string | undefined

afterEach(() => {
  adapter.setup.mockReset()
  if (root !== undefined) rmSync(root, { recursive: true, force: true })
  root = undefined
})

/** Runs the check up to the launch, which fails it, and returns what the session would have started with. */
async function launchedWith(work: string): Promise<SessionStart> {
  mkdirSync(join(work, 'cli', 'claude', '1.0.0'), { recursive: true })
  let seen: SessionStart | undefined
  adapter.setup.mockReturnValue({
    version: async () => '1.0.0 (Claude Code)',
    authStatus: async () => ({ loggedIn: true }),
    sessions: async () => [],
    launch: async (_home: unknown, start: SessionStart) => {
      seen = start
      throw new Error('stop here')
    },
  })
  const home = { key: 'test', dir: join(work, 'account'), agent: 'claude', global: false }
  await expect(
    runCliCheck({ agent: 'claude', home, version: '1.0.0', model: null, usage: false, work, env: () => ({}), say: () => {} }),
  ).rejects.toThrow('stop here')
  return seen!
}

describe("the CLI check's working folder", () => {
  it('is recorded as trusted where no repository surrounds it, as in an installation from npm', async () => {
    root = mkdtempSync(join(tmpdir(), 'cli-check-run-'))

    const start = await launchedWith(root)

    expect(start).toMatchObject({ cwd: join(root, 'session'), trustedRepo: join(root, 'session'), outsideRepo: true })
  })

  it('is what gets the trust inside a checkout too, not the checkout', async () => {
    root = mkdtempSync(join(tmpdir(), 'cli-check-run-'))
    await runGit(root, ['init', '-q'])
    await runGit(root, ['-c', 'user.name=Example', '-c', 'user.email=john@example.com', 'commit', '-q', '--allow-empty', '-m', 'init'])

    const start = await launchedWith(join(root, 'state'))

    expect(start).toMatchObject({ trustedRepo: join(root, 'state', 'session'), outsideRepo: false })
  })
})
