import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CLAUDE_RESETS_URL, ClaudeResets, claudeResetsOf } from './resets.js'

const AT = '2030-01-10T10:00:00.000Z'
const later = (minutes: number) => new Date(Date.parse(AT) + minutes * 60_000).toISOString()
const SAMPLE = JSON.parse(readFileSync('test/fixtures/limits/claude-resets-oauth-usage.json', 'utf8')) as { cedar_ember: { grants: Record<string, unknown>[] } }
const GRANT = SAMPLE.cedar_ember.grants[0]!
const grants = (...patches: Record<string, unknown>[]) => ({ cedar_ember: { eligible: true, grants: patches.map((patch) => ({ ...GRANT, ...patch })) } })
const listOf = (body: unknown) => {
  const reading = claudeResetsOf(body, AT)
  return reading.kind === 'read' ? reading.resets.list : reading.why
}

describe('claudeResetsOf', () => {
  it('reads a full reset with its end', () => {
    expect(claudeResetsOf(SAMPLE, AT)).toEqual({
      kind: 'read',
      resets: { available: 1, applicable: null, list: [{ clears: ['fiveHour', 'sevenDay', 'model'], expiresAt: '2030-02-01T16:00:00.000Z' }], updatedAt: AT },
    })
  })

  it('reads the Fable week, a limit it does not know, and no end', () => {
    expect(listOf(grants({ clears: ['seven_day_overage_included'], ends_at: null }))).toEqual([{ clears: ['model'], expiresAt: null }])
    expect(listOf(grants({ clears: ['something_new'] }))).toMatchObject([{ clears: [] }])
  })

  it('counts each reset of a grant and leaves out the spent, paused, future and ended ones', () => {
    expect(listOf(grants({ resets_left: 2 }))).toHaveLength(2)
    expect(listOf(grants({ resets_left: 0 }, { paused: true }, { starts_at: '2030-01-11T00:00:00Z' }, { ends_at: '2030-01-10T09:00:00Z' }))).toEqual([])
  })

  it('takes a missing block, another shape and a refusal as not known, never as zero', () => {
    expect(listOf({ cedar_ember: null })).toBe('no reset block in the answer')
    expect(listOf('nope')).toBe('no reset block in the answer')
    expect(listOf({ cedar_ember: { eligible: true, grants: {} } })).toBe('no list of resets in the block')
    expect(listOf({ cedar_ember: { eligible: false, ineligible_reason: 'surface', grants: [] } })).toBe('not given: surface')
  })
})

describe('ClaudeResets', () => {
  let dir: string
  const log = vi.fn()
  const signIn = (expiresAt: number) =>
    writeFileSync(join(dir, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'fake-access', refreshToken: 'fake-refresh', expiresAt } }))
  const reader = (answers: (() => Response)[], version: string | null = '9.8.7', enabled = () => true) => {
    const fetchImpl = vi.fn(async (_url: unknown, _init?: RequestInit) => answers.shift()!())
    return { fetchImpl, resets: new ClaudeResets({ timeoutMs: 1000, log, enabled, version: async () => version, fetchImpl: fetchImpl as unknown as typeof fetch }) }
  }
  const answer = (body: unknown, status = 200) => () => new Response(JSON.stringify(body), { status })
  const home = () => ({ key: 'work', dir })

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'claude-resets-'))
    log.mockReset()
    signIn(Date.parse(later(600)))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('asks with the account’s own sign-in under the name of its Claude Code, the only client given the list', async () => {
    const { fetchImpl, resets } = reader([answer(SAMPLE)])
    expect((await resets.read(home(), AT))?.available).toBe(1)
    expect(fetchImpl.mock.calls[0]![0]).toBe(CLAUDE_RESETS_URL)
    expect(fetchImpl.mock.calls[0]![1]).toMatchObject({ headers: { authorization: 'Bearer fake-access', 'user-agent': 'claude-cli/9.8.7 (external, cli)' } })
    expect(fetchImpl.mock.calls[0]![1]?.method).toBeUndefined()
    expect(log).not.toHaveBeenCalled()
  })

  it('asks nothing while the switch is off, and asks at the next poll once it is on (BTN-2386)', async () => {
    let on = false
    const { fetchImpl, resets } = reader([answer(SAMPLE)], '9.8.7', () => on)
    expect(await resets.read(home(), AT)).toBeUndefined()
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(log).not.toHaveBeenCalled()
    on = true
    expect((await resets.read(home(), AT))?.available).toBe(1)
    on = false
    expect(await resets.read(home(), AT)).toBeUndefined()
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('does not ask while the version of Claude Code is not known: a made-up one would be a lie of its own', async () => {
    const { fetchImpl, resets } = reader([], null)
    expect(await resets.read(home(), AT)).toBeUndefined()
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(log.mock.calls).toEqual([['limits: the resets of work are not read: the version of Claude Code is not known']])
  })

  it('waits an hour after a refusal and logs only a change of the outcome', async () => {
    const { fetchImpl, resets } = reader([answer({}, 429), answer({}, 429), answer(SAMPLE)])
    expect(await resets.read(home(), AT)).toBeUndefined()
    expect(await resets.read(home(), later(55))).toBeUndefined()
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(await resets.read(home(), later(60))).toBeUndefined()
    expect(log.mock.calls).toEqual([['limits: the resets of work are not read: the server answered 429']])
    expect((await resets.read(home(), later(120)))?.available).toBe(1)
    expect(log.mock.calls.at(-1)).toEqual(['limits: the resets of work are read again'])
  })

  it('never throws and never asks with an expired or missing sign-in', async () => {
    const broken = reader([() => { throw new Error('offline') }])
    expect(await broken.resets.read(home(), AT)).toBeUndefined()
    signIn(Date.parse(AT))
    const { fetchImpl, resets } = reader([])
    expect(await resets.read(home(), AT)).toBeUndefined()
    rmSync(join(dir, '.credentials.json'))
    expect(await resets.read(home(), AT)).toBeUndefined()
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})
