import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AccountHome } from '../account/homes.js'
import { PinnedCli } from '../agent/pinned.js'
import { claude } from './adapter.js'
import { ClaudeCli } from './cli.js'
import { SdkSessions } from './sdk/host.js'

afterEach(() => vi.restoreAllMocks())

const home: AccountHome = { key: 'test', dir: 'D:/test-account', agent: 'claude', global: false }
const server = (name: string) => ({ name, plugin: null, url: `http://127.0.0.1:1/mcp/p/${name}@i1/${name}` })
const start = { name: 'ABC-1', cwd: 'D:/repo', prompt: 'test', model: null, mcp: [server('tasks')], spare: [server('mail')] }
const session = { agentId: 'job', sessionId: 'session' }

function setup(sdk: boolean) {
  vi.spyOn(PinnedCli.prototype, 'path').mockReturnValue('D:/fake/claude.exe')
  vi.spyOn(SdkSessions.prototype, 'ready').mockReturnValue(true)
  vi.spyOn(SdkSessions.prototype, 'knows').mockResolvedValue(sdk)
  const started = { sessionId: 'session' } as Awaited<ReturnType<ClaudeCli['launch']>>
  return {
    agent: claude.setup({ env: () => ({}), timeoutMs: 1000, workDir: '.temp/declared-adapter', checkedCli: () => true, log: () => {}, onCliChange: () => {}, transport: () => (sdk ? 'sdk' : 'bg') }),
    launch: vi.spyOn(ClaudeCli.prototype, 'launch').mockResolvedValue(started),
    resume: vi.spyOn(ClaudeCli.prototype, 'resume').mockResolvedValue(started),
    sdkLaunch: vi.spyOn(SdkSessions.prototype, 'launch').mockResolvedValue('session'),
    change: vi.spyOn(SdkSessions.prototype, 'change').mockResolvedValue({ errors: {} }),
  }
}

describe('the servers of a Claude session whose set changes while it lives (BTN-2319)', () => {
  it('are all named to a --bg one, those that are off too, on their live addresses', async () => {
    const { agent, launch, resume } = setup(false)
    await agent.launch(home, start)
    await agent.resume(home, session, start)
    for (const extras of [launch.mock.calls[0]![5]!, resume.mock.calls[0]![7]!]) {
      expect(extras.mcp!.map((each) => each.url).sort()).toEqual([`${server('mail').url}?live=ABC-1`, `${server('tasks').url}?live=ABC-1`])
    }
  })

  it('are the set alone for one through the SDK, which is changed by a call', async () => {
    const { agent, sdkLaunch, change } = setup(true)
    await agent.launch(home, start)
    expect(sdkLaunch.mock.calls[0]![1].mcp).toEqual(start.mcp)
    const wanted = { mcp: start.mcp, gone: [], plugins: [] }
    expect(await agent.change!(home, session, wanted)).toEqual({ errors: {} })
    expect(change).toHaveBeenCalledWith(home, 'session', wanted)
  })

  it('cannot be changed by a call in a --bg one', async () => {
    const { agent, change } = setup(false)
    expect(await agent.change!(home, session, { mcp: [], gone: [], plugins: [] })).toBeNull()
    expect(change).not.toHaveBeenCalled()
  })
})
