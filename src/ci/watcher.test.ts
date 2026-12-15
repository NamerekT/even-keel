import { describe, expect, it } from 'vitest'
import type { Git } from '../git/types.js'
import { fail } from '../notice/notice.js'
import type { CiJob, CiRun, CiSource } from './model.js'
import { CiWatch, ERROR_RETRY_MS, POLL_MS, PUSH_WINDOW_MS, RANGE_RETRY_MS, WANT_MS } from './watcher.js'
import type { CiTarget } from './remote.js'
import { verdictOf } from './verdict.js'

const TARGET = { kind: 'forgejo' as const, remote: 'origin', web: 'https://forgejo.example.com', owner: 'john', repo: 'app' }
const GITHUB = { kind: 'github' as const, remote: 'github', web: 'https://github.com', owner: 'john', repo: 'app' }
const GITLAB = { kind: 'gitlab' as const, remote: 'origin', web: 'https://gitlab.com', owner: 'group/sub', repo: 'app' }

function run(id: number, overrides: Partial<CiRun> = {}): CiRun {
  return {
    id,
    number: id,
    title: `run ${id}`,
    workflow: 'test.yml',
    commit: `sha${id}`,
    status: 'success',
    createdAt: '2026-10-12T11:00:00Z',
    startedAt: '2026-10-12T11:00:10Z',
    stoppedAt: '2026-10-12T11:03:10Z',
    url: `https://forgejo.example.com/john/app/actions/runs/${id}`,
    ...overrides,
  }
}

function setup(
  options: { runs?: CiRun[]; source?: false; jobs?: CiJob[]; jobsOf?: (run: CiRun) => CiJob[]; log?: CiSource['log']; rerun?: CiSource['rerun']; main?: string; target?: CiTarget; counted?: boolean } = {},
) {
  let main = options.main ?? 'main'
  let counted = options.counted ?? true
  const branches: (string | undefined)[] = []
  let clock = Date.parse('2026-10-12T12:00:00Z')
  let head = 'sha2'
  const refs: string[] = []
  let runs = options.runs ?? [run(2), run(1)]
  let failure: Error | null = null
  const calls = { runs: 0, jobs: [] as number[], log: [] as string[] }
  const logs: string[] = []
  let changes = 0
  let recovered = 0
  let logCode = 0
  const jobs: CiJob[] = options.jobs ?? [{ id: 1, name: 'test', status: 'success', startedAt: null, stoppedAt: null, steps: null }]
  const source: CiSource = {
    ...(options.log === undefined ? {} : { log: options.log }),
    ...(options.rerun === undefined ? {} : { rerun: options.rerun }),
    runs: async (_limit, branch) => {
      branches.push(branch)
      calls.runs++
      if (failure !== null) throw failure
      return runs
    },
    jobs: async (each) => {
      calls.jobs.push(each.id)
      return options.jobsOf?.(each) ?? jobs
    },
  }
  const git: Git = async (_cwd, args) => {
    if (args[0] === 'rev-parse') {
      refs.push(args.at(-1)!)
      return { code: 0, out: head }
    }
    if (args[0] === 'log') {
      calls.log.push(args.slice(1).join(' '))
      if (logCode !== 0) return { code: logCode, out: 'fatal: bad revision' }
      return { code: 0, out: args.includes('sha1..sha2') ? "p1\t[ABC-2] Second\np2 p3\t[ABC-1] Merged in\np4 p5\tMerge branch 'dev'" : 'p0\t[ABC-9] Other' }
    }
    return { code: 1, out: '' }
  }
  const watch = new CiWatch({
    target: options.target ?? TARGET,
    source: options.source === false ? null : source,
    git,
    repo: 'D:/repos/app',
    main: () => main,
    counted: () => counted,
    now: () => new Date(clock),
    log: (message) => logs.push(message),
    onChange: () => changes++,
    onRecovered: () => recovered++,
  })
  return {
    watch,
    recovered: () => recovered,
    calls,
    refs,
    branches,
    setMain: (branch: string) => (main = branch),
    setCounted: (on: boolean) => (counted = on),
    logs,
    changes: () => changes,
    advance: (ms: number) => (clock += ms),
    push: (sha: string) => (head = sha),
    setRuns: (next: CiRun[]) => (runs = next),
    fail: (error: Error | null) => (failure = error),
    setLogCode: (code: number) => (logCode = code),
  }
}

describe('CiWatch', () => {
  it('links GitLab pipelines and hides a CI without access, then recovers after the token is fixed', async () => {
    expect(setup({ target: GITLAB, source: false }).watch.hidden).toBe(true)
    const t = setup({ target: GITLAB })
    expect(t.watch.view.url).toBe('https://gitlab.com/group/sub/app/-/pipelines')
    t.fail(fail('ci.http', { ci: 'GitLab CI', status: 404 }))
    await t.watch.tick()
    expect(t.watch.hidden).toBe(true)
    t.watch.setSource({ runs: async () => [run(3)], jobs: async () => [] })
    await t.watch.tick()
    expect(t.watch.hidden).toBe(false)
    expect(t.watch.view.current?.runs[0]?.run.id).toBe(3)
  })
  it('scopes every poll to the project branch and drops the previous view when the branch changes live', async () => {
    const t = setup({ main: 'dev' })
    await t.watch.tick()
    expect(t.branches).toEqual(['dev'])
    t.setMain('release/v0.1')
    t.setRuns([])
    await t.watch.tick()
    expect(t.branches).toEqual(['dev', 'release/v0.1'])
    expect(t.watch.view).toMatchObject({ current: null, history: [], pushed: null })
    expect(t.refs.at(-1)).toBe('refs/remotes/origin/release/v0.1')
  })

  it('reads the history once at the start and stays quiet after', async () => {
    const t = setup()
    await t.watch.tick()
    expect(t.watch.view).toMatchObject({ kind: 'forgejo', remote: 'origin', repository: 'john/app', counted: true, url: 'https://forgejo.example.com/john/app/actions', health: 'ok', pushed: null })
    expect(t.watch.view.current).toMatchObject({ commit: 'sha2', title: 'run 2', manual: false, runs: [{ run: { id: 2 } }], tasks: ['ABC-2', 'ABC-1'] })
    expect(t.watch.view.history.map((each) => each.id)).toEqual([2, 1])
    expect(t.calls).toMatchObject({ runs: 1, jobs: [2] })
    expect(t.changes()).toBe(1)

    t.advance(POLL_MS * 10)
    await t.watch.tick()
    expect(t.calls.runs).toBe(1)
  })

  it('gives each push of the history the commits it brought, merges left out, and reads each range once (BTN-1586)', async () => {
    const t = setup()
    await t.watch.tick()
    // The oldest push has no previous one: only its own tasks, what it brought stays unknown.
    expect(t.watch.view.brought).toEqual({ sha2: ['[ABC-2] Second'] })
    expect(t.calls.log).toEqual(['--format=%P%x09%s -50 sha1..sha2', '--format=%P%x09%s -1 sha1'])

    t.setRuns([run(3), run(2), run(1)])
    t.watch.want()
    t.advance(POLL_MS)
    await t.watch.tick()
    expect(t.calls.log.slice(2)).toEqual(['--format=%P%x09%s -50 sha2..sha3'])
    expect(t.watch.view.brought).toEqual({ sha3: ['[ABC-9] Other'], sha2: ['[ABC-2] Second'] })
    expect(t.watch.view.current?.tasks).toEqual(['ABC-9'])
  })

  it('asks git again for a range it could not read only once the remote main moved or a while later (BTN-2153)', async () => {
    const t = setup({ runs: [run(2, { status: 'running' }), run(1)] })
    t.setLogCode(128)
    await t.watch.tick()
    expect(t.calls.log).toHaveLength(2)
    expect(t.watch.view.brought).toEqual({})

    // Polled for the run going: the same commits, still not fetched, are not asked for again.
    t.advance(POLL_MS)
    await t.watch.tick()
    expect(t.calls.runs).toBe(2)
    expect(t.calls.log).toHaveLength(2)

    // A fetch moved the remote main: the commits may be there now.
    t.setLogCode(0)
    t.push('sha3')
    t.advance(POLL_MS)
    await t.watch.tick()
    expect(t.calls.log).toHaveLength(4)
    expect(t.watch.view.brought).toEqual({ sha2: ['[ABC-2] Second'] })
  })

  it('asks git again for a range it could not read after RANGE_RETRY_MS without a move of the main', async () => {
    const t = setup({ runs: [run(2, { status: 'running' }), run(1)] })
    t.setLogCode(128)
    await t.watch.tick()
    t.setLogCode(0)
    for (let at = POLL_MS; at < RANGE_RETRY_MS; at += POLL_MS) {
      t.advance(POLL_MS)
      await t.watch.tick()
    }
    expect(t.calls.log).toHaveLength(2)
    t.advance(POLL_MS)
    await t.watch.tick()
    expect(t.calls.log).toHaveLength(4)
  })

  it('takes the previous push past a run by hand, and gives a run by hand nothing it brought', async () => {
    const t = setup({ runs: [run(2), run(5, { commit: 'sha9', event: 'manual' }), run(1)] })
    await t.watch.tick()
    expect(t.calls.log[0]).toBe('--format=%P%x09%s -50 sha1..sha2')
    expect(t.watch.view.brought).toEqual({ sha2: ['[ABC-2] Second'] })
  })

  it('polls a finished history while the chain wants a fresh verdict, as for a rerun (EKR-88), and goes quiet once it stops asking', async () => {
    const t = setup({ runs: [run(2, { status: 'failure' }), run(1)] })
    await t.watch.tick()
    t.advance(POLL_MS)
    t.watch.want()
    await t.watch.tick()
    expect(t.calls.runs).toBe(2)
    expect(t.watch.view.current?.runs[0]?.run.status).toBe('failure')

    t.setRuns([run(2), run(1)])
    t.advance(POLL_MS)
    t.watch.want()
    await t.watch.tick()
    expect(t.calls.runs).toBe(3)
    expect(t.watch.view.current?.runs[0]?.run.status).toBe('success')

    t.advance(WANT_MS + POLL_MS)
    await t.watch.tick()
    expect(t.calls.runs).toBe(3)
  })

  it('watches the remote’s copy of the project’s main branch, main by default', async () => {
    const plain = setup()
    await plain.watch.tick()
    expect(plain.refs).toEqual(['refs/remotes/origin/main'])
    const named = setup({ main: 'master' })
    await named.watch.tick()
    expect(named.refs).toEqual(['refs/remotes/origin/master'])
  })

  it('polls while a run is unfinished, at most every POLL_MS', async () => {
    const t = setup({ runs: [run(3, { status: 'running', stoppedAt: null }), run(2)] })
    await t.watch.tick()
    t.advance(POLL_MS - 1)
    await t.watch.tick()
    expect(t.calls.runs).toBe(1)
    t.advance(1)
    t.setRuns([run(3), run(2)])
    await t.watch.tick()
    // Run 2 is read once, for the usual length of run 3 while it goes (BTN-1869).
    expect(t.calls).toMatchObject({ runs: 2, jobs: [3, 2, 3] })
    expect(t.watch.view.current?.runs[0]?.run.status).toBe('success')
    t.advance(POLL_MS)
    await t.watch.tick()
    expect(t.calls.runs).toBe(2)
  })

  it('notices a push, polls until a run takes it, then stops', async () => {
    const t = setup()
    await t.watch.tick()
    t.advance(1_000)
    t.push('sha3')
    await t.watch.tick()
    expect(t.calls.runs).toBe(2)
    expect(t.watch.view.pushed).toEqual({ commit: 'sha3', at: '2026-10-12T12:00:01.000Z' })

    t.advance(POLL_MS)
    t.setRuns([run(3, { status: 'queued', createdAt: '2026-10-12T12:00:05Z', startedAt: null, stoppedAt: null }), run(2), run(1)])
    await t.watch.tick()
    expect(t.watch.view.pushed).toBeNull()
    expect(t.watch.view.current?.runs[0]?.run.id).toBe(3)
  })

  it('gives up polling a push no run takes after the push window', async () => {
    const t = setup()
    await t.watch.tick()
    t.push('sha3')
    await t.watch.tick()
    t.advance(PUSH_WINDOW_MS)
    await t.watch.tick()
    const polled = t.calls.runs
    t.advance(POLL_MS)
    await t.watch.tick()
    expect(t.calls.runs).toBe(polled)
    expect(t.watch.view.pushed?.commit).toBe('sha3')
  })

  it('keeps the remote’s main it last read, none before the first look', async () => {
    const t = setup()
    expect(t.watch.remoteHead).toBeNull()
    await t.watch.tick()
    expect(t.watch.remoteHead).toBe('sha2')
    t.push('sha3')
    await t.watch.tick()
    expect(t.watch.remoteHead).toBe('sha3')
  })

  it('polls for a push a CI outside the project’s ci.kinds sees, but never shows it waiting for a run', async () => {
    const t = setup({ counted: false })
    await t.watch.tick()
    t.push('sha3')
    await t.watch.tick()
    expect(t.calls.runs).toBe(2)
    expect(t.watch.view.pushed).toBeNull()
    t.advance(POLL_MS)
    t.setRuns([run(3, { status: 'queued', createdAt: '2026-10-12T12:00:05Z', startedAt: null, stoppedAt: null }), run(2), run(1)])
    await t.watch.tick()
    expect(t.calls.runs).toBe(3)
    expect(t.watch.view.current?.runs[0]?.run.id).toBe(3)
  })

  it('drops the shown push once the project stops counting the CI', async () => {
    const t = setup()
    await t.watch.tick()
    t.push('sha3')
    await t.watch.tick()
    expect(t.watch.view.pushed?.commit).toBe('sha3')
    const changes = t.changes()
    t.setCounted(false)
    await t.watch.tick()
    expect(t.watch.view.pushed).toBeNull()
    expect(t.watch.view.counted).toBe(false)
    expect(t.changes()).toBeGreaterThan(changes)
  })

  it('takes every workflow of the current push with its own jobs, and gives a run by hand no tasks (BTN-828)', async () => {
    const tests = run(4, { workflow: 'Tests', commit: 'sha2', event: 'push', status: 'running', stoppedAt: null })
    const macos = run(3, { workflow: 'macOS', commit: 'sha2', event: 'push' })
    const t = setup({ runs: [tests, macos, run(1, { event: 'push' })] })
    await t.watch.tick()
    expect(t.watch.view.current).toMatchObject({ commit: 'sha2', tasks: ['ABC-2', 'ABC-1'], runs: [{ run: { id: 4 } }, { run: { id: 3 } }] })
    expect(t.calls.jobs).toEqual([4, 3])
    t.advance(POLL_MS)
    await t.watch.tick()
    // The finished macOS run keeps its jobs; the running Tests run is asked again.
    expect(t.calls.jobs).toEqual([4, 3, 4])

    t.setRuns([run(5, { workflow: 'Nightly', commit: 'sha2', event: 'manual', status: 'running', stoppedAt: null }), { ...tests, status: 'success', stoppedAt: '2026-10-12T11:08:10Z' }, macos])
    t.advance(POLL_MS)
    await t.watch.tick()
    expect(t.watch.view.current).toMatchObject({ title: 'Nightly', manual: true, tasks: [], runs: [{ run: { id: 5 } }] })
  })

  it('shows an error and retries it slowly', async () => {
    const t = setup()
    t.fail(fail('ci.unreachable', { ci: 'Forgejo' }))
    await t.watch.tick()
    expect(t.watch.view.health).toBe('error')
    expect(t.watch.view.error).toMatchObject({ code: 'ci.unreachable' })
    expect(t.logs).toEqual(['ci: origin of D:/repos/app: Forgejo: the API did not answer'])

    t.advance(ERROR_RETRY_MS - 1)
    await t.watch.tick()
    expect(t.calls.runs).toBe(1)
    t.fail(null)
    t.advance(1)
    await t.watch.tick()
    expect(t.watch.view).toMatchObject({ health: 'ok', error: null })
  })

  it('logs an error once per change: when it appears and when the CI answers again', async () => {
    const t = setup()
    const missing = fail('ci.http', { ci: 'Forgejo', status: 404 })
    t.fail(missing)
    await t.watch.tick()
    t.advance(ERROR_RETRY_MS)
    await t.watch.tick()
    expect(t.calls.runs).toBe(2)
    expect(t.logs).toEqual(['ci: origin of D:/repos/app: Forgejo: the API answered HTTP 404'])

    t.fail(null)
    t.advance(ERROR_RETRY_MS)
    await t.watch.tick()
    t.fail(missing)
    t.advance(ERROR_RETRY_MS)
    t.push('sha9')
    await t.watch.tick()
    expect(t.logs.slice(1)).toEqual(['ci: origin of D:/repos/app answers again', 'ci: origin of D:/repos/app: Forgejo: the API answered HTTP 404'])
    expect(t.recovered()).toBe(1)
  })

  it('is off without a token and never asks', async () => {
    const t = setup({ source: false })
    await t.watch.tick()
    expect(t.watch.view).toMatchObject({ health: 'off', error: { code: 'ci.noToken', params: { kind: 'forgejo' } } })
  })

  it('asks at once when a token appears, and goes off again when it is removed', async () => {
    const t = setup({ source: false })
    await t.watch.tick()
    const source: CiSource = { runs: async () => [run(3)], jobs: async () => [] }
    t.watch.setSource(source)
    expect(t.watch.view).toMatchObject({ health: 'ok', error: null })
    await t.watch.tick()
    expect(t.watch.view.history.map((each) => each.id)).toEqual([3])
    t.watch.setSource(null)
    expect(t.watch.view).toMatchObject({ health: 'off', error: { code: 'ci.noToken' } })
    expect(t.changes()).toBeGreaterThan(0)
  })
})

describe('CiWatch and runs no runner took (BTN-761)', () => {
  const passed: CiJob = { id: 1, name: 'lint', status: 'success', startedAt: null, stoppedAt: null, steps: [] }
  const untaken: CiJob = { id: 2, name: 'e2e', status: 'cancelled', startedAt: null, stoppedAt: null, steps: [], notTaken: true }
  const broken: CiJob = { id: 3, name: 'test', status: 'failure', startedAt: null, stoppedAt: null, steps: [] }

  it('marks a failed run whose every unsuccessful job no runner took, and asks for its jobs once', async () => {
    const t = setup({ runs: [run(3, { status: 'failure' }), run(2, { status: 'failure', stoppedAt: '2026-10-12T11:15:10Z' })], jobs: [passed, untaken] })
    await t.watch.tick()
    expect(t.watch.view.history.map((each) => each.notTaken)).toEqual([true, true])
    expect(t.watch.view.current?.runs[0]?.run.notTaken).toBe(true)
    expect(t.calls.jobs).toEqual([3, 2])

    t.advance(POLL_MS)
    t.watch.want()
    await t.watch.tick()
    expect(t.calls).toMatchObject({ runs: 2, jobs: [3, 2] })
    expect(t.watch.view.history.map((each) => each.notTaken)).toEqual([true, true])
  })

  it('leaves a run red where a job really failed, even beside jobs no runner took', async () => {
    const t = setup({ runs: [run(1), run(2, { status: 'failure' })], jobs: [untaken, broken] })
    await t.watch.tick()
    expect(t.watch.view.history.map((each) => each.notTaken)).toEqual([undefined, undefined])
  })

  it('asks again once the run ends anew, as after a rerun', async () => {
    const t = setup({ runs: [run(1), run(2, { status: 'failure' })], jobs: [untaken] })
    await t.watch.tick()
    t.setRuns([run(1), run(2, { status: 'failure', stoppedAt: '2026-10-12T11:40:00Z' })])
    t.advance(POLL_MS)
    t.watch.want()
    await t.watch.tick()
    expect(t.calls.jobs).toEqual([1, 2, 2])
  })

  it('keeps a run red and the CI answering when its jobs cannot be read, and asks again at the next poll', async () => {
    const t = setup()
    const asked: number[] = []
    t.watch.setSource({
      runs: async () => [run(1), run(2, { status: 'failure' })],
      jobs: async (each) => {
        asked.push(each.id)
        if (each.id === 2) throw fail('ci.http', { ci: 'Forgejo', status: 502 })
        return [passed]
      },
    })
    await t.watch.tick()
    expect(t.watch.view.health).toBe('ok')
    expect(t.watch.view.history[1]?.notTaken).toBeUndefined()
    expect(t.logs).toEqual(['ci: origin of D:/repos/app: the jobs of run 2 are not read: Forgejo: the API answered HTTP 502'])
    t.advance(POLL_MS)
    t.watch.want()
    await t.watch.tick()
    expect(asked).toEqual([1, 2, 2])
  })
})

describe('CiWatch and the usual length of a run going (BTN-1869)', () => {
  const job = (name: string, status: CiJob['status']): CiJob => ({ id: 0, name, status, startedAt: null, stoppedAt: null, steps: null })
  const short = [job('gate', 'success'), job('test', 'skipped')]
  const full = [job('gate', 'success'), job('test', 'success')]
  const going = run(10, { commit: 'sha2', status: 'running', stoppedAt: null })
  const history = [going, run(9, { commit: 'sha9', stoppedAt: '2026-10-12T11:00:30Z' }), run(8, { commit: 'sha8', stoppedAt: '2026-10-12T11:08:10Z' }), run(7, { commit: 'sha7', stoppedAt: '2026-10-12T11:00:30Z' })]

  it('compares a run with the past runs that ran the same jobs, reading each finished run once', async () => {
    let now = [job('gate', 'success'), job('test', 'running')]
    const t = setup({ runs: history, jobsOf: (each) => (each.id === 10 ? now : each.id === 8 ? full : short) })
    await t.watch.tick()
    expect(t.watch.view.current?.runs[0]?.run.usual).toBe(480_000)
    expect(t.watch.view.history.map((each) => each.usual)).toEqual([480_000, undefined, undefined, undefined])
    expect(t.calls.jobs).toEqual([10, 9, 8, 7])

    now = [job('gate', 'success'), job('test', 'skipped')]
    t.advance(POLL_MS)
    await t.watch.tick()
    expect(t.watch.view.current?.runs[0]?.run.usual).toBe(20_000)
    expect(t.calls.jobs).toEqual([10, 9, 8, 7, 10])
  })

  it('takes the past runs that ran the most jobs while the jobs of the run are not decided', async () => {
    const t = setup({ runs: history, jobsOf: (each) => (each.id === 10 ? [job('gate', 'running'), job('test', 'queued')] : each.id === 8 ? full : short) })
    await t.watch.tick()
    expect(t.watch.view.current?.runs[0]?.run.usual).toBe(480_000)
  })

  it('reads no jobs of finished runs while nothing of their workflow is going', async () => {
    const t = setup({ runs: [run(11, { workflow: 'Nightly', status: 'running', stoppedAt: null }), ...history.slice(1)] })
    await t.watch.tick()
    expect(t.calls.jobs).toEqual([11])
    expect(t.watch.view.current?.runs[0]?.run.usual).toBeUndefined()
  })
})

describe('CiWatch and a run GitHub calls queued while its jobs run (BTN-1576)', () => {
  const queued = run(3, { status: 'queued', startedAt: null, stoppedAt: null, createdAt: '2026-10-12T11:50:00Z' })
  const job = (id: number, overrides: Partial<CiJob>): CiJob => ({ id, name: `job ${id}`, status: 'queued', startedAt: null, stoppedAt: null, steps: [], ...overrides })

  it('takes the run for one at work once a job got a runner, in the push and the history, and the verdict waits for it', async () => {
    const jobs = [
      job(1, { status: 'success', startedAt: '2026-10-12T11:50:20Z', stoppedAt: '2026-10-12T11:55:00Z' }),
      job(2, { status: 'running', startedAt: '2026-10-12T11:50:10Z' }),
      job(3, { name: 'test', waitingSince: '2026-10-12T11:50:00Z' }),
    ]
    const t = setup({ target: GITHUB, runs: [queued, run(2)], jobs })
    await t.watch.tick()
    expect(t.watch.view.current?.runs[0]?.run).toMatchObject({ id: 3, status: 'running', startedAt: '2026-10-12T11:50:10Z' })
    expect(t.watch.view.history[0]).toMatchObject({ id: 3, status: 'running' })
    expect(verdictOf([t.watch.view], 'sha3', '2026-10-12T11:50:00Z', new Date('2026-10-12T12:00:00Z'))).toEqual({ state: 'pending' })
  })

  it('leaves a run queued while no job got a runner, and the commit goes unchecked after STUCK_MS', async () => {
    const t = setup({ target: GITHUB, runs: [queued, run(2)], jobs: [job(1, { waitingSince: queued.createdAt }), job(2, { waitingSince: queued.createdAt })] })
    await t.watch.tick()
    expect(t.watch.view.history[0]?.status).toBe('queued')
    expect(verdictOf([t.watch.view], 'sha3', queued.createdAt, new Date('2026-10-12T12:00:00Z'))).toMatchObject({ state: 'unavailable', reasons: [{ code: 'ci.notTaken' }] })
  })
})

describe('CiWatch.rerun (BTN-846)', () => {
  it('reruns through the source and polls the finished history again at once', async () => {
    const reran: number[] = []
    const t = setup({ runs: [run(2, { status: 'failure' }), run(1)], rerun: async (each) => void reran.push(each.id) })
    await t.watch.tick()
    expect(t.watch.rerunnable).toBe(true)
    t.advance(1000)
    await t.watch.rerun(run(2, { status: 'failure' }))
    expect(reran).toEqual([2])
    await t.watch.tick()
    expect(t.calls.runs).toBe(2)
  })

  it('throws ci.rerunUnsupported for a source without a rerun', async () => {
    const t = setup()
    expect(t.watch.rerunnable).toBe(false)
    await expect(t.watch.rerun(run(2))).rejects.toMatchObject({ notice: { code: 'ci.rerunUnsupported', params: { ci: 'Forgejo' } } })
  })
})

describe('CiWatch.failed', () => {
  const red = run(2, { status: 'failure' })
  const failedJobs: CiJob[] = [
    { id: 1, name: 'lint', status: 'success', startedAt: null, stoppedAt: null, steps: [] },
    { id: 5, name: 'test', status: 'failure', startedAt: null, stoppedAt: null, steps: [] },
  ]

  it('reuses the jobs of the current run and reads the tail of the first failed job', async () => {
    const asked: number[] = []
    const t = setup({ runs: [red, run(1)], jobs: failedJobs, log: async (job) => (asked.push(job.id), '2026-10-12T11:00:00.1Z a\n2026-10-12T11:00:01.1Z FAIL\n') })
    await t.watch.tick()
    expect(await t.watch.failed(red)).toEqual({ kind: 'forgejo', run: red, jobs: failedJobs, log: 'a\nFAIL' })
    expect(t.calls.jobs).toEqual([2])
    expect(asked).toEqual([5])
  })

  it('asks for the jobs of an older run and leaves the log out when the CI gives none', async () => {
    const t = setup({ runs: [run(3), red], jobs: failedJobs })
    await t.watch.tick()
    expect(await t.watch.failed(red)).toEqual({ kind: 'forgejo', run: red, jobs: failedJobs, log: null })
    expect(t.calls.jobs).toEqual([3, 2])
  })

  it('keeps what it read when the log fails', async () => {
    const t = setup({ runs: [red], jobs: failedJobs, log: async () => { throw fail('ci.http', { ci: 'GitHub Actions', status: 410 }) } })
    expect(await t.watch.failed(red)).toEqual({ kind: 'forgejo', run: red, jobs: failedJobs, log: null })
    expect(t.logs).toHaveLength(1)
  })

  it('hides GitHub Actions without a token and while the token does not reach them, and shows them once it does', async () => {
    expect(setup({ target: GITHUB, source: false }).watch.hidden).toBe(true)
    const t = setup({ target: GITHUB })
    expect(t.watch.hidden).toBe(false)
    t.fail(fail('ci.http', { ci: 'GitHub Actions', status: 404 }))
    await t.watch.tick()
    expect(t.watch.hidden).toBe(true)
    t.fail(null)
    t.advance(ERROR_RETRY_MS)
    await t.watch.tick()
    expect(t.watch.hidden).toBe(false)
    t.fail(fail('ci.denied', { ci: 'GitHub Actions', status: 403 }))
    t.watch.setSource(null)
    expect(t.watch.hidden).toBe(true)
  })

  it('hides a Forgejo watch by the same rule: no profile on its host, a refused token or a repository it does not see', async () => {
    expect(setup({ source: false }).watch.hidden).toBe(true)
    const t = setup()
    t.fail(fail('ci.denied', { ci: 'Forgejo', status: 401 }))
    await t.watch.tick()
    expect(t.watch.hidden).toBe(true)
    const unseen = setup()
    unseen.fail(fail('ci.http', { ci: 'Forgejo', status: 404 }))
    await unseen.watch.tick()
    expect(unseen.watch.hidden).toBe(true)
    const down = setup()
    down.fail(fail('ci.http', { ci: 'Forgejo', status: 502 }))
    await down.watch.tick()
    expect(down.watch).toMatchObject({ hidden: false, view: { health: 'error' } })
  })

  it('turns a Forgejo watch off, not hidden, while the repository has Actions off, both ways (BTN-1500)', async () => {
    const t = setup()
    await t.watch.tick()
    expect(t.watch).toMatchObject({ hidden: false, off: false })
    t.fail(fail('ci.actionsOff', { ci: 'Forgejo' }))
    t.advance(ERROR_RETRY_MS)
    t.watch.want()
    await t.watch.tick()
    expect(t.watch).toMatchObject({ hidden: false, off: true })
    t.fail(null)
    t.advance(ERROR_RETRY_MS)
    await t.watch.tick()
    expect(t.watch).toMatchObject({ hidden: false, off: false, view: { health: 'ok' } })
    t.watch.setSource(null)
    expect(t.watch).toMatchObject({ hidden: true, off: false })
  })
})
