import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isAlive } from '../agent/process.js'
import { TurnRegistry } from '../codex/turns.js'
import { OpenCodeCli } from './cli.js'
import { waitsForJobs } from './waits.js'

vi.mock('./db.js', () => ({ sessionStamp: vi.fn(async () => undefined), sessionList: vi.fn() }))
vi.mock('../agent/process.js', () => ({ isAlive: vi.fn(), killTree: vi.fn() }))
vi.mock('../codex/process.js', async (original) => ({ ...await original<typeof import('../codex/process.js')>(), polledProcessStartedAt: async () => undefined }))

const folders: string[] = []
beforeEach(() => void vi.mocked(isAlive).mockReturnValue(true))
afterEach(() => {
  for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const event = (type: string, more: Record<string, unknown> = {}) => JSON.stringify({ type, timestamp: 1, sessionID: 'ses_a', ...more })
const wait = event('background_wait', { jobs: [{ id: 'job_1', kind: 'shell', title: 'npm test' }] })
const stop = event('step_finish', { part: { reason: 'stop' } })
const step = [event('step_start'), event('text', { part: { text: 'Still waiting.' } }), stop]

function registered(lines: string[]) {
  const root = mkdtempSync(join(tmpdir(), 'ek-opencode-waits-'))
  folders.push(root)
  const registry = new TurnRegistry(join(root, 'turns'))
  const startedAt = Date.now()
  const out = registry.turnFile('DEMO-1', startedAt)
  const write = (all: string[]) => writeFileSync(out, `${all.join('\n')}\n`)
  write(lines)
  registry.save({ sessionId: 'ses_a', name: 'DEMO-1', cwd: root, account: 'demo', startedAt, pid: 123, out })
  const cli = new OpenCodeCli(() => 'unused', 100, () => ({}), registry)
  const entry = async () => (await cli.sessions({ key: 'demo', dir: root, agent: 'opencode', global: false }))[0]!
  return { entry, write }
}

describe('a turn of OpenCode 2 that waits for its background jobs', () => {
  it('is live while it waits', async () => {
    expect(await registered([...step, wait]).entry()).toMatchObject({ status: 'busy', pid: 123 })
  })

  it('stays live after one more step with as many jobs, which writes no new wait', async () => {
    expect(await registered([...step, wait, ...step]).entry()).toMatchObject({ status: 'busy', pid: 123 })
  })

  it('stays live when the wait is too far back for the tail of the output', async () => {
    const long = event('text', { part: { text: 'x'.repeat(70 * 1024) } })
    const { entry } = registered([...step, wait, event('step_start'), long, stop])
    expect(await entry()).toMatchObject({ status: 'busy', pid: 123 })
    expect(await entry()).toMatchObject({ status: 'busy', pid: 123 })
  })

  it('is over once its process exits, and not cut off', async () => {
    const { entry } = registered([...step, wait, ...step])
    await entry()
    vi.mocked(isAlive).mockReturnValue(false)
    const over = await entry()
    expect(over).toMatchObject({ status: 'idle', resting: true })
    expect(over.cutOff).toBeUndefined()
  })

  it('is cut off when its process goes during the wait', async () => {
    vi.mocked(isAlive).mockReturnValue(false)
    expect(await registered([...step, wait]).entry()).toMatchObject({ status: 'idle', cutOff: true })
  })

  it('is over on an error, its process still there', async () => {
    expect(await registered([...step, wait, ...step, event('error', { error: { type: 'unknown', message: 'It failed.' } })]).entry()).toMatchObject({ status: 'idle', resting: true })
  })

  it('is over on its last step when it never waited, and live again when a wait comes after that step', async () => {
    const { entry, write } = registered(step)
    expect(await entry()).toMatchObject({ status: 'idle', resting: true })
    write([...step, wait, ...step])
    expect(await entry()).toMatchObject({ status: 'busy', pid: 123 })
  })
})

describe('waitsForJobs', () => {
  it('takes only the event itself, not its name in a text or a tool output', () => {
    expect(waitsForJobs(`ERROR cleanup\n${wait}\n`)).toBe(true)
    expect(waitsForJobs(event('text', { part: { text: 'the event "background_wait"' } }))).toBe(false)
    expect(waitsForJobs(event('tool_use', { part: { type: 'background_wait' } }))).toBe(false)
    expect(waitsForJobs('"background_wait"')).toBe(false)
  })
})
