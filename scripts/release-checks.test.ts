import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CHECKS, lineOf, startOf, stateOf, type Check, type Job, type Run } from './release-checks.js'

const check = (name: string): Check => CHECKS.find((one) => one.name === name)!
const macos = check('macOS')
const trackers = check('Tracker contract')
const huly = check('Huly contract')

let id = 0
function run(over: Partial<Run> = {}): Run {
  id += 1
  return {
    id, event: 'workflow_dispatch', status: 'completed', conclusion: 'success', display_title: 'macOS',
    html_url: `https://example.com/runs/${id}`, run_started_at: `2026-01-01T00:00:${String(id % 60).padStart(2, '0')}Z`, ...over,
  }
}
const tested: Job[] = [{ conclusion: 'success', steps: [{ name: 'Run npm ci', conclusion: 'success' }] }]
const untested: Job[] = [{ conclusion: 'success', steps: [{ name: 'Run npm ci', conclusion: 'skipped' }] }, { conclusion: 'skipped', steps: [] }]
const failed: Job[] = [{ conclusion: 'failure', steps: [] }]
const state = (of: Check, runs: Run[], jobs: Job[] = tested) => stateOf(of, runs, async () => jobs)

describe('stateOf', () => {
  it('is missing on a commit with no run', async () => {
    expect((await state(macos, [])).kind).toBe('missing')
  })

  it('is green after a run by hand, whose jobs it does not ask for', async () => {
    const jobs = async (): Promise<Job[]> => { throw new Error('not needed') }
    expect((await stateOf(macos, [run()], jobs)).kind).toBe('green')
  })

  it('does not count a night: it is listed under the commit of main and checks out dev', async () => {
    expect((await state(macos, [run({ event: 'schedule' })])).kind).toBe('missing')
  })

  it("does not count a pull request's run: it checks the merge with the base", async () => {
    expect((await state(macos, [run({ event: 'pull_request' })])).kind).toBe('missing')
  })

  it('counts a push that ran the tests', async () => {
    expect((await state(macos, [run({ event: 'push' })])).kind).toBe('green')
  })

  it('does not count a green push that skipped the tests, and looks at the run before it', async () => {
    const before = run({ conclusion: 'failure', run_started_at: '2026-01-01T01:00:00Z' })
    const push = run({ event: 'push', run_started_at: '2026-01-01T02:00:00Z' })
    expect((await state(macos, [push], untested)).kind).toBe('missing')
    expect((await stateOf(macos, [before, push], async (of) => of === push ? untested : failed)).kind).toBe('red')
  })

  it('goes by the run started last, a re-run of an older one too', async () => {
    const older = run({ run_started_at: '2026-01-01T01:00:00Z' })
    const newer = run({ run_started_at: '2026-01-01T02:00:00Z', conclusion: 'failure' })
    expect((await state(macos, [older, newer], failed)).kind).toBe('red')
    expect((await state(macos, [{ ...older, run_started_at: '2026-01-01T03:00:00Z' }, newer], failed)).kind).toBe('green')
  })

  it('is running while the last run is not over, though an earlier one is green', async () => {
    const last = run({ status: 'queued', conclusion: null, run_started_at: '2026-01-02T00:00:00Z' })
    expect((await state(macos, [run(), last])).kind).toBe('running')
  })

  it('tells a run no runner took from a red one', async () => {
    const cancelled: Job[] = [{ conclusion: 'success', steps: [] }, { conclusion: 'cancelled', steps: [] }]
    expect((await state(macos, [run({ conclusion: 'failure' })], cancelled)).kind).toBe('stuck')
    expect((await state(macos, [run({ conclusion: 'cancelled' })], cancelled)).kind).toBe('stuck')
    expect((await state(macos, [run({ conclusion: 'failure' })], [...cancelled, { conclusion: 'timed_out', steps: [] }])).kind).toBe('red')
  })

  it('tells the Huly contract from the other trackers by the title of the run', async () => {
    const runs = [run({ display_title: 'Tracker contract' })]
    expect((await state(trackers, runs)).kind).toBe('green')
    expect((await state(huly, runs)).kind).toBe('missing')
    expect((await state(huly, [run({ display_title: 'Huly contract' })])).kind).toBe('green')
  })
})

describe('what to do', () => {
  it('starts what is missing on the branch, Huly through its own script', () => {
    expect(startOf(macos, { kind: 'missing' }, 'release/v0.4')).toEqual(['gh', 'workflow', 'run', 'macos.yml', '--ref', 'release/v0.4'])
    expect(startOf(huly, { kind: 'missing' }, 'release/v0.4')).toEqual(['sh', 'scripts/huly-contract.sh', 'release/v0.4'])
  })

  it('runs again only the jobs no runner took', () => {
    expect(startOf(macos, { kind: 'stuck', run: run({ id: 7 }) }, 'dev')).toEqual(['gh', 'run', 'rerun', '7', '--failed'])
  })

  it('brings Huly up again for a contract that was cut off', () => {
    expect(startOf(huly, { kind: 'stuck', run: run({ id: 7 }) }, 'dev')).toEqual(['sh', 'scripts/huly-contract.sh', 'dev'])
  })

  it('starts nothing that is green, at work or red', () => {
    for (const kind of ['green', 'running', 'red'] as const) expect(startOf(macos, { kind, run: run() }, 'dev')).toBeUndefined()
  })

  it('names the run and the way on in a line', () => {
    const one = run({ id: 7, html_url: 'https://example.com/runs/7' })
    expect(lineOf(macos, { kind: 'green', run: one })).toBe('macOS: green, https://example.com/runs/7')
    expect(lineOf(macos, { kind: 'missing' })).toContain('npm run release-checks -- --start')
    expect(lineOf(macos, { kind: 'stuck', run: one })).toContain('npm run release-checks -- --start')
    expect(lineOf(macos, { kind: 'red', run: one })).toContain('gh run rerun 7 --failed')
    expect(lineOf(huly, { kind: 'red', run: one })).toContain('sh scripts/huly-contract.sh')
  })
})

describe('the workflows', () => {
  it('start by hand, and one a push starts skips the step a run without tests is told by', () => {
    for (const { file } of CHECKS) {
      const text = readFileSync(`.github/workflows/${file}`, 'utf8')
      expect(text).toContain('workflow_dispatch:')
      if (/^ {2}push:/m.test(text)) expect(text).toMatch(/if: steps\.changes\.outputs\.code == 'true'\r?\n\s+run: npm ci/)
    }
  })

  it('are asked for by publish.yml before it publishes', () => {
    const text = readFileSync('.github/workflows/publish.yml', 'utf8')
    expect(text.indexOf('npm run release-checks')).toBeGreaterThan(text.indexOf('run: npm ci'))
    expect(text.indexOf('npm run release-checks')).toBeLessThan(text.indexOf('- name: npm publish'))
  })
})
