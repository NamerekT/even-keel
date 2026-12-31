import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TurnRegistry } from '../codex/turns.js'
import { resetTimeOf } from '../limits/reset.js'
import { lampOf } from '../sessions/agents.js'
import { OpenCodeCli, parseWriteAnswer, turnError } from './cli.js'
import { sessionRows } from './db.js'
import { SampleDatabase } from './db-v2.fixture.js'
import { foldSession } from './transcript.js'

vi.mock('../agent/process.js', () => ({ isAlive: () => true, killTree: vi.fn() }))
vi.mock('../codex/process.js', async (original) => ({ ...await original<typeof import('../codex/process.js')>(), polledProcessStartedAt: async () => undefined }))

const T0 = Date.parse('2026-12-23T06:00:00.000Z')
const HOUR = 60 * 60_000
const folders: string[] = []
afterEach(() => {
  for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const event = (type: string, error: Record<string, unknown>, more: Record<string, unknown> = {}) => JSON.stringify({ type, timestamp: T0, sessionID: 'ses_a', error, ...more })
const foldOf = (error: Record<string, unknown>) => foldSession([], [], undefined, false, [turnError(event('error', error), 'ses_a')!])

describe('an error of OpenCode 2', () => {
  it.each(['rate-limit', 'free-limit', 'go-limit', 'budget-limit', 'model-budget-limit', 'chatgpt-limit', 'chatgpt-workspace-limit', 'quota'])('takes provider.%s for a limit that ends when the provider says', (type) => {
    const { apiError } = foldOf({ type: `provider.${type}`, message: 'Please wait.', retryAfterMs: 5 * HOUR })
    expect(apiError).toMatchObject({ kind: 'limit', text: 'Please wait. The limit resets in 5 hours.' })
    expect(resetTimeOf(apiError!.text, apiError!.at)).toBe('2026-12-23T11:00:00.000Z')
  })

  it("takes the reset OpenCode's console names in the body before the wait", () => {
    const body = JSON.stringify({ type: 'error', error: { type: 'GoUsageLimitError' }, metadata: { resetsAt: '2026-12-25T06:00:00.000Z' } })
    expect(foldOf({ type: 'provider.go-limit', message: 'Go limit.', status: 429, response: { body }, retryAfterMs: HOUR }).apiError?.text).toBe('Go limit. The limit resets in 2 days.')
  })

  it('names no reset without a wait, or with one past 45 days', () => {
    for (const wait of [{}, { retryAfterMs: 46 * 24 * HOUR }, { retryAfterMs: 0 }]) expect(foldOf({ type: 'provider.rate-limit', message: 'Please wait.', ...wait }).apiError).toMatchObject({ kind: 'limit', text: 'Please wait.' })
  })

  it.each([
    ['provider.quota', { status: 402 }, 'credit'],
    ['provider.quota', { status: 429, response: { body: '{"error":{"code":"insufficient_quota"}}' } }, 'credit'],
    ['provider.auth', { status: 401, response: { body: '{"error":{"message":"User not found.","code":401}}' } }, 'auth'],
    ['provider.auth', {}, 'auth'],
    ['provider.invalid-request', { status: 401 }, 'auth'],
    ['provider.auth', { status: 403, response: { body: '{"error":{"message":"This model is not available to your project."}}' } }, 'error'],
    ['provider.auth', { status: 403, response: { body: '{"error":{"message":"Invalid API key."}}' } }, 'auth'],
    // OpenCode Zen answers 401 for money, caps and a model it does not serve, which no new key mends.
    ['provider.auth', { status: 401, response: { body: '{"type":"error","error":{"type":"CreditsError","message":"Insufficient balance."}}' } }, 'error'],
    ['provider.auth', { status: 401, response: { body: '{"type":"error","error":{"type":"ModelError","message":"Model is disabled."}}' } }, 'error'],
    ['provider.go-access', { status: 403 }, 'error'],
    ['provider.no-route', {}, 'error'],
    ['compaction.failed', {}, 'error'],
    ['unknown', {}, 'error'],
  ])('takes %s with %j for %s', (type, more, kind) => {
    expect(foldOf({ type, message: 'It failed.', ...more }).apiError).toMatchObject({ kind, text: 'It failed.' })
  })

  it("throws a one-off turn's error with the provider's words", () => {
    expect(() => parseWriteAnswer(event('error', { type: 'provider.auth', message: 'Bad key' }), null, 0)).toThrow('Bad key')
  })

  it("counts the wait from the end of the refused step, and shows the turn's own event of it once", async () => {
    const db = new SampleDatabase('v2')
    folders.push(db.dir)
    const error = { type: 'provider.rate-limit', message: 'Slow down.', status: 429, retryAfterMs: HOUR }
    db.session2('ses_a', T0)
    db.message2('msg_1', 'ses_a', 'user', T0, { text: 'DEMO-1' })
    db.message2('msg_2', 'ses_a', 'assistant', T0 + 1, { model: { providerID: 'opencode', id: 'big-pickle' }, time: { created: T0 + 1, completed: T0 + 30 * 60_000 }, error })
    const rows = (await sessionRows(db.dir, 'ses_a'))!
    expect(JSON.parse(rows.messages[1]!.data).error.data.resetsAt).toBe('2026-12-23T07:30:00.000Z')
    const summary = foldSession(rows.messages, rows.parts, undefined, false, [turnError(event('error', error), 'ses_a')!])
    expect(summary.feed.filter((line) => line.kind === 'error')).toHaveLength(1)
  })
})

describe('a repeat OpenCode 2 waits for', () => {
  const retry = (error: Record<string, unknown>) => event('retry', error, { messageID: 'msg_2', attempt: 1, nextRetryAt: T0 + 15 * 60_000 })
  const registered = (tail: string) => {
    const root = mkdtempSync(join(tmpdir(), 'ek-opencode-retry-'))
    folders.push(root)
    const registry = new TurnRegistry(join(root, 'turns'))
    const startedAt = Date.now()
    const out = registry.turnFile('DEMO-1', startedAt)
    writeFileSync(out, `${tail}\npermission requested: read (.env); auto-rejecting\n`)
    registry.save({ sessionId: 'ses_a', name: 'DEMO-1', cwd: root, account: 'demo', startedAt, pid: 123, out })
    return { cli: new OpenCodeCli(() => 'unused', 100, () => ({}), registry), home: { key: 'demo', dir: root, agent: 'opencode', global: false } }
  }

  it('is a limit at once when the provider wants longer than OpenCode waits, with the process kept', async () => {
    const { cli, home } = registered(retry({ type: 'provider.rate-limit', message: 'Slow down.', retryAfterMs: 3 * HOUR }))
    const entry = (await cli.sessions(home))[0]!
    expect(entry).toMatchObject({ status: 'idle', pid: 123 })
    const { apiError } = foldSession([], [], undefined, false, await cli.turnErrors('ses_a'))
    expect(apiError).toMatchObject({ kind: 'limit', text: 'Slow down. The limit resets in 3 hours.' })
    expect(lampOf(entry, apiError!.kind)).toBe('limit')
  })

  it.each([{ retryAfterMs: 15 * 60_000 }, {}])('is left to OpenCode with %j', async (wait) => {
    const { cli, home } = registered(retry({ type: 'provider.rate-limit', message: 'Slow down.', ...wait }))
    expect((await cli.sessions(home))[0]).toMatchObject({ status: 'busy', pid: 123 })
    expect(await cli.turnErrors('ses_a')).toEqual([])
  })

  it('is over once the model answers', async () => {
    const { cli, home } = registered(`${retry({ type: 'provider.rate-limit', message: 'Slow down.', retryAfterMs: 3 * HOUR })}\n${JSON.stringify({ type: 'text', timestamp: T0 + 1, sessionID: 'ses_a', part: { type: 'text', text: 'On it.' } })}`)
    expect((await cli.sessions(home))[0]).toMatchObject({ status: 'busy' })
    expect(await cli.turnErrors('ses_a')).toEqual([])
  })
})
