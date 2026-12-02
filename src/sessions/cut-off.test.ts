import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AccountHome } from '../account/homes.js'
import { CodexCli } from '../codex/cli.js'
import type { CodexPlugins } from '../codex/plugins.js'
import { TurnRegistry } from '../codex/turns.js'
import { CopilotCli } from '../copilot/cli.js'
import { OpenCodeCli } from '../opencode/cli.js'
import type { AgentEntry } from './agents.js'

// Every turn process is gone, as after a restart of Even Keel that killed them with the service.
vi.mock('../agent/process.js', () => ({ isAlive: () => false, killTree: vi.fn(), stopTree: vi.fn() }))

type Lister = (registry: TurnRegistry) => { sessions(home: AccountHome): Promise<AgentEntry[]> }

const CLIS: { name: string; cli: Lister; midTurn: unknown[]; ended: unknown[] }[] = [
  {
    name: 'codex',
    cli: (registry) => new CodexCli(() => 'unused', 1000, () => ({}), registry, {} as CodexPlugins),
    midTurn: [{ type: 'turn.started' }, { type: 'item.started', item: { type: 'command_execution' } }],
    ended: [{ type: 'turn.started' }, { type: 'turn.completed', usage: {} }],
  },
  {
    name: 'opencode',
    cli: (registry) => new OpenCodeCli(() => 'unused', 1000, () => ({}), registry),
    midTurn: [{ type: 'step_start', sessionID: 'ses_demo' }, { type: 'tool_use', sessionID: 'ses_demo', part: { tool: 'edit' } }],
    ended: [{ type: 'step_start', sessionID: 'ses_demo' }, { type: 'step_finish', sessionID: 'ses_demo', part: { reason: 'stop' } }],
  },
  {
    name: 'copilot',
    cli: (registry) => new CopilotCli(() => 'unused', 1000, () => ({}), registry),
    midTurn: [{ type: 'session.start' }, { type: 'tool.execution_start' }],
    ended: [{ type: 'session.start' }, { type: 'result', sessionId: 'ses_demo' }],
  },
]

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'ek-cut-off-'))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe.each(CLIS)('a $name turn whose process is gone (BTN-1966)', ({ cli, midTurn, ended }) => {
  const home: AccountHome = { key: 'demo', dir: '', agent: 'demo', global: false }

  async function listed(events: unknown[] | string, stopped = false): Promise<AgentEntry> {
    const registry = new TurnRegistry(join(root, 'turns'))
    const out = registry.turnFile('DEMO-1', 1_000)
    writeFileSync(out, typeof events === 'string' ? events : events.map((event) => `${JSON.stringify(event)}\n`).join(''))
    registry.save({ sessionId: 'ses_demo', name: 'DEMO-1', cwd: root, account: 'demo', startedAt: 1_000, pid: 4242, out, ...(stopped && { stopped }) })
    return (await cli(registry).sessions({ ...home, dir: root }))[0]!
  }

  it('rests cut off when its output stops mid-turn', async () => {
    expect(await listed(midTurn)).toMatchObject({ status: 'idle', resting: true, cutOff: true })
  })

  it('rests cut off when it was killed before its first event (BTN-1995)', async () => {
    expect(await listed([])).toMatchObject({ status: 'idle', resting: true, cutOff: true })
  })

  it("rests as usual when the turn wrote its end, or its CLI's error instead of events", async () => {
    expect((await listed(ended)).cutOff).toBeUndefined()
    expect((await listed('Error: unknown provider\n')).cutOff).toBeUndefined()
  })

  it('is no cut off turn once Even Keel stopped the session', async () => {
    expect((await listed(midTurn, true)).cutOff).toBeUndefined()
  })
})

describe('an OpenCode turn that ended on a stream error Even Keel wrote', () => {
  it('is not cut off', async () => {
    const registry = new TurnRegistry(join(root, 'turns'))
    const out = registry.turnFile('DEMO-1', 1_000)
    writeFileSync(out, `${JSON.stringify({ type: 'step_start', sessionID: 'ses_demo' })}\n${JSON.stringify({ type: 'even_keel_stream_error', sessionID: 'ses_demo', timestamp: 2_000, error: {} })}\n`)
    registry.save({ sessionId: 'ses_demo', name: 'DEMO-1', cwd: root, account: 'demo', startedAt: 1_000, pid: 4242, out })
    const [entry] = await new OpenCodeCli(() => 'unused', 1000, () => ({}), registry).sessions({ key: 'demo', dir: root, agent: 'opencode', global: false })
    expect(entry?.cutOff).toBeUndefined()
  })
})
