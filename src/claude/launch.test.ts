import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AccountHome } from '../account/homes.js'
import type { AgentEntry } from '../sessions/agents.js'
import { ClaudeCli } from './cli.js'

// On macOS a launch first reads the folder's Keychain item through `security`: here there is none.
vi.mock('node:child_process', () => ({ execFile: vi.fn(), spawn: vi.fn(), spawnSync: vi.fn(() => ({ status: 44, stdout: '', signal: null })) }))
let home: AccountHome

beforeEach(async () => {
  await mkdir('.temp', { recursive: true })
  const dir = await mkdtemp(resolve('.temp', 'launch-claude-'))
  home = { key: 'global', dir, global: true, agent: 'claude' }
})
afterEach(async () => { vi.restoreAllMocks(); await rm(home.dir, { recursive: true, force: true }) })

const OLD = '395bd47f-0000-4000-8000-000000000000'
const NEW = '887b94e1-0000-4000-8000-000000000000'

function entry(sessionId: string, fields: Partial<AgentEntry> = {}): AgentEntry {
  return { id: sessionId.slice(0, 8), sessionId, name: 'ABC-1', cwd: home.dir, kind: 'bg', startedAt: Date.now(), ...fields }
}

/** Launches `ABC-1` with `claude --bg` printing `printed`; each poll of `claude agents` gets the next of `listings`. */
async function launched(printed: string, ...listings: AgentEntry[][]): Promise<AgentEntry> {
  vi.mocked(execFile).mockImplementation((...args: unknown[]) => {
    const callback = args.at(-1) as (error: null, result: { stdout: string; stderr: string }) => void
    callback(null, { stdout: printed, stderr: '' })
    return {} as ReturnType<typeof execFile>
  })
  const cli = new ClaudeCli(() => process.execPath, 1000, () => ({}))
  const agents = vi.spyOn(cli, 'agents')
  for (const listed of listings) agents.mockResolvedValueOnce(listed)
  return cli.launch(home, 'ABC-1', home.dir, 'prompt', null)
}

describe('ClaudeCli.launch', () => {
  // BTN-2769: "New session" pressed seconds after the session appeared.
  it('takes the printed job, not a session of the same name stopped moments ago', async () => {
    const old = entry(OLD, { state: 'stopped', startedAt: Date.now() - 500 })
    const found = await launched('backgrounded · 887b94e1 · ABC-1\n', [old], [old, entry(NEW)])
    expect(found.sessionId).toBe(NEW)
  })

  it('finds the session by its name when no job was printed', async () => {
    const found = await launched('', [entry(NEW, { name: 'ABC-2' }), entry(OLD)])
    expect(found.sessionId).toBe(OLD)
  })
})
