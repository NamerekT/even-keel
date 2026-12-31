import { describe, expect, it } from 'vitest'
import type { TaskSession } from '../../../src/chain/launches.js'
import { NO_PROFILE } from '../../../src/sessions/profiles.js'
import { taskRun } from '../../../src/sessions/runs.js'
import type { EvenKeelState } from '../../../src/state.js'
import { createFakeSource } from '../live/fake.js'
import { nextLaunch, runUnderWay, sameLaunchModel } from './runUnderWay.js'

const profile = (id: string, name: string, model: string, effort: string | null = null) => ({ ...NO_PROFILE, id, name, provider: 'claude', model, effort })

/** The fake's ABC-6: its session is on Opus 5.5, high, as jane.roe. */
function state(patch: Partial<EvenKeelState> = {}): EvenKeelState {
  const base = createFakeSource('?chain=pins&delay=0').snapshot().state!
  return {
    ...base,
    runs: {},
    modelNames: {},
    config: { ...base.config, profiles: [profile('opus', 'Latest Opus', 'opus', 'high'), profile('sonnet', 'Latest Sonnet', 'sonnet'), profile('low', 'Opus, low', 'opus', 'low')] },
    ...patch,
  }
}
const jane = { provider: 'claude', key: 'jane.roe' }
const john = (of: EvenKeelState) => ({ provider: 'claude', key: of.account.accounts.find((each) => each.agent === 'claude' && each.status?.email === 'john.doe@example.com')!.key })
const at = (of: EvenKeelState, run: Parameters<typeof taskRun>[0]) => runUnderWay(of, 'ABC', 'ABC-6', taskRun(run))

describe('what the next session starts on (BTN-2734)', () => {
  const next = (run: Parameters<typeof taskRun>[0]) => nextLaunch(state({ runs: { ABC: { 'ABC-6': taskRun(run) } } }), 'ABC', 'ABC-6').name

  it('goes by the profile', () => {
    expect(next({ profile: 'sonnet' })).toBe('Latest Sonnet')
  })

  it("goes by the model of a task's own setup, which has no name to read in a sentence", () => {
    expect(next({ provider: 'claude', model: 'opus', effort: 'low' })).toBe('Opus')
  })

  it('goes by the agent where nothing names a model', () => {
    expect(next({ provider: 'codex', account: { provider: 'codex', key: 'codex' } })).toBe('Codex')
  })
})

describe('what a live session stays on (BTN-2511)', () => {
  it('says nothing while the session runs on what is picked', () => {
    expect(at(state(), { profile: 'opus', account: jane })).toEqual({ launch: null, machine: null })
  })

  it('names the session by its model and the pick by its profile', () => {
    expect(at(state(), { profile: 'sonnet', account: jane }).launch).toEqual({ now: 'Opus 5.5', next: 'Latest Sonnet' })
  })

  it('names the effort or the account where only that differs', () => {
    const of = state()
    expect(at(of, { profile: 'low', account: jane }).launch).toEqual({ now: 'Opus 5.5 (high)', next: 'Opus, low (low)' })
    const { launch } = at(of, { profile: 'opus', account: john(of) })
    expect(launch!.now).toMatch(/^Opus 5\.5 \(.+\)$/)
    expect(launch!.next).toMatch(/^Latest Opus \(.+\)$/)
    expect(launch!.next).not.toBe(launch!.now)
  })

  it('names the machine of a session the task is no longer pinned to', () => {
    const run = (machine: string) => ({ sessionId: state().sessions.find((each) => each.task === 'ABC-6')!.sessionId, machine }) as TaskSession
    const of = state({ taskSessions: { 'ABC-6': [run('machine-1')] } })
    expect(at(of, { profile: 'opus', account: jane, machines: ['machine-1'] }).machine).toBeNull()
    expect(at(of, { profile: 'opus', account: jane, machines: ['machine-2'] }).machine).toBe(of.machineNames!['machine-1'])
    expect(at(of, { profile: 'opus', account: jane }).machine).toBeNull()
  })

  it('says nothing once the session is over, or before its model is known', () => {
    const of = state()
    const over = { ...of, sessions: of.sessions.map((each) => ({ ...each, lamp: 'finished' as const })) }
    expect(at(over, { profile: 'sonnet', account: jane })).toEqual({ launch: null, machine: null })
    const silent = { ...of, sessions: of.sessions.map((each) => ({ ...each, model: null, effort: null })) }
    expect(at(silent, { profile: 'sonnet', account: jane }).launch).toBeNull()
  })
})

describe('sameLaunchModel', () => {
  it.each([
    ['claude', 'claude-opus-5-5', 'opus', true],
    ['claude', 'claude-opus-5-5-20260901', 'claude-opus-5.5', true],
    ['claude', 'claude-opus-5-5', 'claude-opus-5-5[1m]', true],
    ['claude', 'claude-opus-5-5', 'sonnet', false],
    ['claude', 'claude-opus-5-5', 'claude-opus-5-4', false],
    ['claude', 'claude-fable-5', 'fable', true],
    ['codex', 'gpt-6.1-sol', 'latest:gpt-sol', true],
    ['codex', 'gpt-6.1-terra', 'latest:gpt-sol', false],
    ['opencode', 'anthropic/claude-opus-5.5', 'openrouter/anthropic/claude-opus-5.5', true],
  ])('%s: %s for %s — %s', (provider, ran, wanted, same) => {
    expect(sameLaunchModel(provider, ran, wanted)).toBe(same)
  })
})
