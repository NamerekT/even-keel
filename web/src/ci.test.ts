import { describe, expect, it } from 'vitest'
import type { CiRun, CiView, CurrentRun } from '../../src/ci/model.js'
import { ciLevel, runnerText, worstCiLevel } from './ci.js'
import { formatLineTime } from './format.js'
import { t } from './i18n/index.js'

const NOW = new Date('2026-10-12T12:00:00Z')

function run(overrides: Partial<CiRun> = {}): CiRun {
  return {
    id: 1,
    number: 1,
    title: 'run',
    workflow: 'test.yml',
    commit: 'abc',
    status: 'success',
    createdAt: '2026-10-12T11:59:00Z',
    startedAt: '2026-10-12T11:59:05Z',
    stoppedAt: '2026-10-12T11:59:50Z',
    url: 'https://ci.example.com/runs/1',
    ...overrides,
  }
}

const push = (...runs: CiRun[]): CurrentRun => ({ commit: 'abc', title: 'run', manual: false, tasks: [], runs: runs.map((each) => ({ run: each, jobs: [] })) })

function view(overrides: Partial<CiView> = {}): CiView {
  return {
    kind: 'forgejo',
    remote: 'origin',
    repository: 'john/app',
    counted: true,
    url: 'https://ci.example.com',
    health: 'ok',
    error: null,
    checkedAt: NOW.toISOString(),
    current: push(run()),
    history: [],
    pushed: null,
    ...overrides,
  }
}

describe('ciLevel', () => {
  it('follows the current push', () => {
    expect(ciLevel(view(), NOW)).toBe('success')
    expect(ciLevel(view({ current: push(run({ status: 'failure' })) }), NOW)).toBe('failure')
    expect(ciLevel(view({ current: push(run({ status: 'running', stoppedAt: null })) }), NOW)).toBe('running')
    expect(ciLevel(view({ current: push(run({ status: 'cancelled' })) }), NOW)).toBe('idle')
    expect(ciLevel(view({ current: null }), NOW)).toBe('idle')
  })

  it('is at work while any workflow of the push is, and red once one fails (BTN-828)', () => {
    const running = run({ id: 2, workflow: 'macOS', status: 'running', stoppedAt: null })
    expect(ciLevel(view({ current: push(run(), running) }), NOW)).toBe('running')
    expect(ciLevel(view({ current: push(run({ status: 'failure' }), running) }), NOW)).toBe('failure')
  })

  it('takes a run no runner took for runs not taken, not red (BTN-761)', () => {
    expect(ciLevel(view({ current: push(run({ status: 'failure', notTaken: true })) }), NOW)).toBe('stuck')
  })

  it('counts a fresh push as running and a stale one as stuck', () => {
    expect(ciLevel(view({ pushed: { commit: 'def', at: '2026-10-12T11:59:30Z' } }), NOW)).toBe('running')
    expect(ciLevel(view({ pushed: { commit: 'def', at: '2026-10-12T11:50:00Z' } }), NOW)).toBe('stuck')
  })

  it('puts the health first', () => {
    expect(ciLevel(view({ health: 'error' }), NOW)).toBe('error')
    expect(ciLevel(view({ health: 'off', current: null }), NOW)).toBe('off')
  })
})

describe('worstCiLevel', () => {
  it('shows what needs a look first', () => {
    expect(worstCiLevel([view(), view({ current: push(run({ status: 'failure' })) })], NOW)).toBe('failure')
    expect(worstCiLevel([view({ health: 'off' }), view()], NOW)).toBe('off')
    expect(worstCiLevel([view(), view({ health: 'error' })], NOW)).toBe('error')
  })

  it('leaves a CI the project does not count out while another is counted (BTN-828)', () => {
    const uncounted = view({ counted: false, current: push(run({ status: 'failure' })) })
    expect(worstCiLevel([view(), uncounted], NOW)).toBe('success')
    expect(worstCiLevel([uncounted], NOW)).toBe('failure')
  })
})

describe('runnerText', () => {
  const next = (at: string) => ({ attempt: 3, of: 10, next: at })

  it('says no runner took it while nothing is known of reruns', () => {
    expect(runnerText(undefined, NOW)).toBe(t.ci.notTaken)
  })

  it('names the attempt to come and its time', () => {
    const at = '2026-10-12T12:05:00Z'
    expect(runnerText(next(at), NOW)).toBe(t.ci.notTakenNext(3, 10, formatLineTime(at)))
  })

  it('shows no past time for a rerun that is due and held back', () => {
    expect(runnerText(next('2026-10-12T11:00:00Z'), NOW)).toBe(t.ci.notTakenDue(3, 10))
  })

  it('says why it gave up', () => {
    expect(runnerText({ attempt: 10, of: 10, gaveUp: 'limit' }, NOW)).toBe(t.ci.notTakenLimit(10))
    expect(runnerText({ attempt: 0, of: 10, gaveUp: 'refused' }, NOW)).toBe(t.ci.notTakenRefused)
  })
})
