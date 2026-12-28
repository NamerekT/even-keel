import { describe, expect, it } from 'vitest'
import type { CiJob, CiRun, CiSource } from '../ci/model.js'
import { CiWatch } from '../ci/watcher.js'
import type { EventDraft } from '../event-log/model.js'
import type { Git } from '../git/types.js'
import { fail } from '../notice/notice.js'
import type { MainGate } from './model.js'
import { RunnerRetries, RUNNER_ATTEMPTS, RUNNER_PAUSE_MS } from './runnerretry.js'

const TARGET = { kind: 'github' as const, remote: 'origin', web: 'https://github.example.com', owner: 'john', repo: 'app' }
const START = Date.parse('2026-12-28T12:00:00Z')

function run(id: number, overrides: Partial<CiRun> = {}): CiRun {
  return {
    id,
    number: id,
    title: `run ${id}`,
    workflow: 'macos.yml',
    commit: `sha${id}`,
    status: 'failure',
    event: 'push',
    createdAt: '2026-12-28T11:30:00Z',
    startedAt: '2026-12-28T11:30:10Z',
    stoppedAt: '2026-12-28T11:45:00Z',
    url: `https://github.example.com/john/app/actions/runs/${id}`,
    ...overrides,
  }
}

const job = (name: string, over: Partial<CiJob>): CiJob => ({ id: 1, name, status: 'success', startedAt: null, stoppedAt: null, steps: [], ...over })
const untakenJob = job('test', { status: 'cancelled', notTaken: true })

/** One repository on a fake CI: what `runs` lists and what each rerun does to it. */
function forge() {
  let runs: CiRun[] = [run(2), run(1, { commit: 'sha1', status: 'success', createdAt: '2026-12-28T10:00:00Z' })]
  const jobs: Record<number, CiJob[]> = { 2: [untakenJob], 1: [job('test', {})] }
  const reruns: number[] = []
  let refusal: Error | null = null
  let rerunnable = true
  const source = (): CiSource => ({
    runs: async () => structuredClone(runs),
    jobs: async (each) => structuredClone(jobs[each.id] ?? []),
    ...(rerunnable
      ? {
          rerun: async (each: CiRun) => {
            reruns.push(each.id)
            if (refusal !== null) throw refusal
            set(each.id, { status: 'queued', stoppedAt: null, startedAt: null })
          },
        }
      : {}),
  })
  const set = (id: number, over: Partial<CiRun>) => (runs = runs.map((each) => (each.id === id ? { ...each, ...over } : each)))
  return {
    source,
    set,
    jobs,
    reruns,
    add: (next: CiRun) => (runs = [next, ...runs]),
    refuse: (error: Error | null) => (refusal = error),
    without: () => (rerunnable = false),
  }
}

function setup(options: { projects?: string[]; enabled?: boolean; rerunnable?: boolean } = {}) {
  const clock = { now: START }
  const ci = forge()
  if (options.rerunnable === false) ci.without()
  const gates: Record<string, MainGate> = {}
  const events: EventDraft[] = []
  const logs: string[] = []
  const saves = { count: 0 }
  let enabled = options.enabled ?? true
  let head = 'sha2'
  const git: Git = async (_cwd, args) => (args[0] === 'rev-parse' ? { code: 0, out: head } : { code: 0, out: '' })
  const projects = options.projects ?? ['ABC']
  const start = () => {
    const watches = projects.map((project) => ({
      project,
      watch: new CiWatch({ target: TARGET, source: ci.source(), git, repo: `D:/repos/${project}`, now: () => new Date(clock.now), log: (m) => logs.push(m), onChange: () => {} }),
    }))
    const retries = new RunnerRetries({
      gates: () => gates,
      watches: () => watches,
      enabled: () => enabled,
      save: () => saves.count++,
      event: (draft) => events.push(draft),
      log: (message) => logs.push(message),
      now: () => new Date(clock.now),
    })
    return { watches, retries }
  }
  let live = start()
  const flush = () => new Promise<void>((resolve) => setImmediate(resolve))
  /** A CI tick of the service: each watch polls what is due, then the retries look. */
  const tick = async () => {
    for (const { watch } of live.watches) await watch.tick()
    live.retries.step()
    await flush()
  }
  const wait = async (ms: number) => {
    // The service ticks every few seconds; a tick a minute is enough for the watches' poll periods.
    for (let left = ms; left > 0; left -= 60_000) {
      clock.now += Math.min(60_000, left)
      await tick()
    }
  }
  /** The runner gave the rerun up too: the run ends untaken again. */
  const endUntaken = async (id = 2) => {
    ci.set(id, { status: 'failure', stoppedAt: new Date(clock.now).toISOString() })
    await wait(60_000)
  }
  const record = (project = projects[0]!) => Object.values(gates[project]?.retries ?? {})[0]
  return {
    ci,
    gates,
    events,
    logs,
    saves,
    clock,
    tick,
    wait,
    endUntaken,
    record,
    view: () => live.retries.viewOf(projects[0]!, live.watches[0]!.watch.view),
    push: (sha: string) => (head = sha),
    disable: () => (enabled = false),
    restart: () => (live = start()),
  }
}

describe('RunnerRetries', () => {
  it('reruns at once a run that ended longer than the pause ago', async () => {
    const t = setup()
    await t.tick()
    expect(t.ci.reruns).toEqual([2])
    expect(t.view()).toBeUndefined()
  })

  it('waits the pause out from the end of the run', async () => {
    const t = setup()
    t.ci.set(2, { stoppedAt: '2026-12-28T11:55:00Z' })
    await t.tick()
    expect(t.view()).toEqual({ 2: { attempt: 1, of: RUNNER_ATTEMPTS, next: '2026-12-28T12:10:00.000Z' } })
    await t.wait(9 * 60_000)
    expect(t.ci.reruns).toEqual([])
    await t.wait(2 * 60_000)
    expect(t.ci.reruns).toEqual([2])
    expect(t.record()).toMatchObject({ attempts: 1, counted: true })
  })

  it('stops after ten reruns and says so', async () => {
    const t = setup()
    await t.tick()
    for (let n = 1; n <= RUNNER_ATTEMPTS; n++) {
      await t.endUntaken()
      await t.wait(RUNNER_PAUSE_MS + 60_000)
    }
    expect(t.ci.reruns).toHaveLength(RUNNER_ATTEMPTS)
    expect(t.view()).toEqual({ 2: { attempt: RUNNER_ATTEMPTS, of: RUNNER_ATTEMPTS, gaveUp: 'limit' } })
    await t.wait(RUNNER_PAUSE_MS * 2)
    expect(t.ci.reruns).toHaveLength(RUNNER_ATTEMPTS)
  })

  it('leaves a run alone once a newer commit has a run', async () => {
    const t = setup()
    t.ci.set(2, { stoppedAt: '2026-12-28T11:55:00Z' })
    await t.tick()
    t.ci.add(run(3, { status: 'success', createdAt: '2026-12-28T12:01:00Z', stoppedAt: '2026-12-28T12:04:00Z' }))
    await t.wait(RUNNER_PAUSE_MS * 2)
    expect(t.ci.reruns).toEqual([])
    expect(t.view()).toBeUndefined()
  })

  it('leaves a run alone once a newer commit is pushed, though no run has taken it', async () => {
    const t = setup()
    t.ci.set(2, { stoppedAt: '2026-12-28T11:55:00Z' })
    await t.tick()
    t.push('sha3')
    await t.wait(RUNNER_PAUSE_MS * 2)
    expect(t.ci.reruns).toEqual([])
  })

  it('does not start on an old commit of the history', async () => {
    const t = setup()
    t.ci.add(run(3, { status: 'success', createdAt: '2026-12-28T11:50:00Z' }))
    await t.wait(RUNNER_PAUSE_MS * 2)
    expect(t.ci.reruns).toEqual([])
    expect(t.gates.ABC?.retries ?? {}).toEqual({})
  })

  it('keeps the count and the time of the next try over a restart of the service', async () => {
    const t = setup()
    await t.tick()
    await t.endUntaken()
    t.restart()
    await t.wait(60_000)
    expect(t.view()).toEqual({ 2: { attempt: 2, of: RUNNER_ATTEMPTS, next: new Date(t.clock.now - 120_000 + RUNNER_PAUSE_MS).toISOString() } })
    expect(t.ci.reruns).toEqual([2])
    await t.wait(RUNNER_PAUSE_MS)
    expect(t.ci.reruns).toEqual([2, 2])
    expect(t.record()).toMatchObject({ attempts: 2 })
  })

  it('counts a rerun made by hand and does not make it again', async () => {
    const t = setup()
    t.ci.set(2, { stoppedAt: '2026-12-28T11:55:00Z' })
    await t.tick()
    // By hand, before the pause ran out: nothing polls the finished history until the try is due.
    t.ci.set(2, { status: 'queued', stoppedAt: null })
    await t.wait(RUNNER_PAUSE_MS)
    expect(t.ci.reruns).toEqual([])
    expect(t.record()).toMatchObject({ attempts: 1, counted: true })
    await t.endUntaken()
    expect(t.record()).toMatchObject({ attempts: 1 })
    expect(t.view()).toMatchObject({ 2: { attempt: 2 } })
  })

  it('counts a rerun by hand that was over before it looked', async () => {
    const t = setup()
    t.ci.set(2, { stoppedAt: '2026-12-28T11:55:00Z' })
    await t.tick()
    t.ci.set(2, { stoppedAt: '2026-12-28T12:08:00Z' })
    await t.wait(RUNNER_PAUSE_MS)
    expect(t.ci.reruns).toEqual([])
    expect(t.record()).toMatchObject({ attempts: 1, ended: '2026-12-28T12:08:00Z' })
  })

  it('reruns once for two projects of one repository', async () => {
    const t = setup({ projects: ['ABC', 'XYZ'] })
    await t.tick()
    await t.tick()
    expect(t.ci.reruns).toEqual([2])
    await t.endUntaken()
    await t.wait(RUNNER_PAUSE_MS + 60_000)
    expect(t.ci.reruns).toEqual([2, 2])
    expect(Object.values(t.gates).flatMap((gate) => Object.values(gate.retries ?? {}))).toHaveLength(1)
  })

  it('leaves a run where a job really failed to the fix', async () => {
    const t = setup()
    t.ci.jobs[2] = [untakenJob, job('e2e', { status: 'failure' })]
    await t.wait(RUNNER_PAUSE_MS * 2)
    expect(t.ci.reruns).toEqual([])
    expect(t.gates.ABC?.retries ?? {}).toEqual({})
  })

  it('holds back while the chain still waits for the verdict on the commit', async () => {
    const t = setup()
    t.gates.ABC = { check: { commit: 'sha2', at: '2026-12-28T11:30:00Z', tasks: ['ABC-1'] } }
    await t.wait(RUNNER_PAUSE_MS)
    expect(t.ci.reruns).toEqual([])
    delete t.gates.ABC.check
    await t.wait(2 * 60_000)
    expect(t.ci.reruns).toEqual([2])
  })

  it('does not hold back while the chain waits for its own rerun of a real failure', async () => {
    const t = setup()
    t.gates.ABC = { check: { commit: 'sha2', at: '2026-12-28T11:30:00Z', tasks: ['ABC-1'] }, rerun: { commit: 'sha2', at: '2026-12-28T11:40:00Z', runs: [] } }
    await t.wait(2 * 60_000)
    expect(t.ci.reruns).toEqual([2])
  })

  it('leaves a run of a schedule or a pull request alone', async () => {
    const t = setup()
    t.ci.set(2, { event: 'schedule' })
    await t.wait(RUNNER_PAUSE_MS * 2)
    t.ci.set(2, { event: 'pull' })
    await t.wait(RUNNER_PAUSE_MS * 2)
    expect(t.ci.reruns).toEqual([])
  })

  it('does nothing while the setting is off or the CI cannot rerun', async () => {
    const off = setup({ enabled: false })
    await off.wait(RUNNER_PAUSE_MS * 2)
    expect(off.ci.reruns).toEqual([])
    expect(off.view()).toBeUndefined()
    const without = setup({ rerunnable: false })
    await without.wait(RUNNER_PAUSE_MS * 2)
    expect(without.gates).toEqual({})
  })

  it('gives a run up at a token without the right to rerun it, with a warning', async () => {
    const t = setup()
    t.ci.refuse(fail('ci.rerunDenied', { ci: 'GitHub Actions' }))
    await t.wait(RUNNER_PAUSE_MS * 3)
    expect(t.ci.reruns).toEqual([2])
    expect(t.view()).toEqual({ 2: { attempt: 1, of: RUNNER_ATTEMPTS, gaveUp: 'refused' } })
    expect(t.events).toMatchObject([{ level: 'warning', notice: { code: 'eventLog.ciRunnerRerunFailed' }, place: { view: 'settings' } }])
  })

  it('tries again after the pause when the CI did not answer the rerun', async () => {
    const t = setup()
    t.ci.refuse(fail('ci.unreachable', { ci: 'GitHub Actions' }))
    await t.tick()
    t.ci.refuse(null)
    await t.wait(RUNNER_PAUSE_MS - 60_000)
    expect(t.ci.reruns).toEqual([2])
    await t.wait(2 * 60_000)
    expect(t.ci.reruns).toEqual([2, 2])
    expect(t.record()).toMatchObject({ attempts: 2, counted: true })
  })

  it('does not start on a run that ended long ago', async () => {
    const t = setup()
    t.ci.set(2, { createdAt: '2026-12-26T11:30:00Z', stoppedAt: '2026-12-26T11:45:00Z' })
    t.ci.set(1, { createdAt: '2026-12-25T10:00:00Z' })
    await t.wait(RUNNER_PAUSE_MS * 2)
    expect(t.ci.reruns).toEqual([])
  })
})
