import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Reporter, SerializedError, TestModule, TestRunEndReason, Vitest } from 'vitest/node'
import { SeededFiles, repeatOrder } from './vitest-file-order.js'

/** Where every vitest run of a working folder leaves its report, relative to the folder (each worktree has its own). */
export const LAST_RUN_REPORT = '.temp/vitest-last.json'

const MAX_TAIL_LINES = 20

export interface RunError { name?: string, message: string, stack?: string, diff?: string }
/** `retries` — how many times the test ran again (`retry` of a slow runner, test/slow-runner.ts); a pass keeps the errors of the attempts before. */
export interface RunTest { name: string, state: 'passed' | 'failed' | 'skipped' | 'pending', errors: RunError[], retries?: number }
/** A test file: `errors` are its own, outside any test — an import that failed, a hook of a suite; `ms` — its import and tests. */
export interface RunFile { file: string, errors: RunError[], tests: RunTest[], ms?: number }
/** `ms` — the run from its start to its end, as vitest's "Duration", without `queuedMs`, its wait for other large runs (`test/run-queue.ts`); `seed` — of a run in random file order. */
export interface LastRun { reason: TestRunEndReason, files: RunFile[], unhandled: RunError[], ms?: number, queuedMs?: number, seed?: number }

const SLOWEST_FILES = 10

interface Failure { file: string, test?: string, errors: RunError[] }

function failures(run: LastRun): Failure[] {
  return run.files.flatMap(file => [
    ...(file.errors.length > 0 ? [{ file: file.file, errors: file.errors }] : []),
    ...file.tests.filter(test => test.state === 'failed').map(test => ({ file: file.file, test: test.name, errors: test.errors })),
  ])
}

/** The tests that passed only on a retry, with the errors of the attempts that failed: a flake seen, not hidden. */
function passedOnRetry(run: LastRun): Required<Failure>[] {
  return run.files.flatMap(file => file.tests
    .filter(test => test.state === 'passed' && (test.retries ?? 0) > 0)
    .map(test => ({ file: file.file, test: test.name, errors: test.errors })))
}

function totals(run: LastRun) {
  const tests = run.files.flatMap(file => file.tests)
  const count = (state: RunTest['state']) => tests.filter(test => test.state === state).length
  return { files: run.files.length, tests: tests.length, passed: count('passed'), failed: count('failed'), skipped: count('skipped'), pending: count('pending') }
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
const firstLine = (text: string) => (text.split('\n')[0] ?? '').slice(0, 160)

function verdict(run: LastRun, report: string): string {
  const head = `vitest: ${run.reason === 'passed' ? 'passed' : run.reason.toUpperCase()} — `
  if (run.files.length === 0) return `${head}no test files ran; report ${report}`
  const sum = totals(run)
  const counts = ([['failed', sum.failed], ['passed', sum.passed], ['skipped', sum.skipped], ['unfinished', sum.pending]] as const)
    .filter(([, n]) => n > 0).map(([word, n]) => `${n} ${word}`)
  const brokenFiles = run.files.filter(file => file.errors.length > 0).length
  const retried = passedOnRetry(run).length
  const extras = [
    ...(brokenFiles > 0 ? [`${plural(brokenFiles, 'file')} failed outside its tests`] : []),
    ...(run.unhandled.length > 0 ? [plural(run.unhandled.length, 'unhandled error')] : []),
    ...(retried > 0 ? [`${retried} passed only on a retry`] : []),
  ]
  const took = run.ms === undefined ? '' : ` in ${Math.round(run.ms / 1000)} s`
  const tests = `${counts.length > 0 ? counts.join(', ') : '0'} of ${plural(sum.tests, 'test')} in ${plural(sum.files, 'file')}${took}`
  return `${head}${[tests, ...extras].join(', ')}; report ${report}`
}

function cut(lines: string[], room: number, what: string, report: string): string[] {
  if (lines.length <= room) return lines
  if (room <= 0) return []
  return [...lines.slice(0, room - 1), `… ${lines.length - room + 1} more ${what}: report ${report}`]
}

/**
 * The last lines of a run: a line for each failed test (`FAIL file > suite > test`), each file broken outside its tests
 * and each unhandled error, then each test that passed only on a retry with its first failure (`RETRIED file > test:
 * Test timed out in …`), the seed and the command that repeats a red random order, then the verdict — at most twenty lines, failures first, so `| tail -3` still names what failed.
 */
export function lastRunTail(run: LastRun, report: string): string[] {
  const failed = [
    ...failures(run).map(failure => failure.test === undefined
      ? `FAIL ${failure.file}: ${firstLine(failure.errors[0]?.message ?? '')}`
      : `FAIL ${failure.file} > ${failure.test}`),
    ...run.unhandled.map(error => `ERROR unhandled ${error.name === undefined ? '' : `${error.name}: `}${firstLine(error.message)}`),
  ]
  const retried = passedOnRetry(run).map(test => `RETRIED ${test.file} > ${test.test}: ${firstLine(test.errors[0]?.message ?? '')}`)
  const order = run.seed === undefined || run.reason === 'passed' ? [] : [`ORDER random, seed ${run.seed}; again: ${repeatOrder(run.seed)} (docs/tests.md, "Sharing a worker")`]
  const room = MAX_TAIL_LINES - 1 - order.length
  const shownFailed = cut(failed, room, 'failed', report)
  const shownRetried = cut(retried, room - shownFailed.length, 'passed only on a retry', report)
  return [...shownFailed, ...shownRetried, ...order, verdict(run, report)]
}

/**
 * The run's report file: the totals and every failure with its errors, so a failure is read without a rerun; `retried`,
 * when any test passed only on a retry, with the errors of its failed attempts; `durationMs`, `queuedMs`
 * when the run waited for its turn, and the `slowest` files, so a slower suite shows without a run of its own (BTN-1832).
 */
export function lastRunReport(run: LastRun, finishedAt: string) {
  const { pending, ...sum } = totals(run)
  const retried = passedOnRetry(run)
  const timed = run.files.flatMap(({ file, ms }) => (ms === undefined ? [] : [{ file, ms }]))
  const slowest = timed.sort((a, b) => b.ms - a.ms).slice(0, SLOWEST_FILES)
  return {
    reason: run.reason,
    finishedAt,
    ...(run.ms !== undefined ? { durationMs: run.ms } : {}),
    ...(run.queuedMs ? { queuedMs: run.queuedMs } : {}),
    totals: pending > 0 ? { ...sum, unfinished: pending } : sum,
    failed: failures(run),
    ...(retried.length > 0 ? { retried } : {}),
    unhandled: run.unhandled,
    ...(slowest.length > 0 ? { slowest } : {}),
  }
}

function runError(error: SerializedError): RunError {
  const { name, message, stack, diff } = error as SerializedError & { diff?: string }
  return {
    ...(typeof name === 'string' && name !== 'Error' ? { name } : {}),
    message: String(message ?? ''),
    ...(typeof stack === 'string' ? { stack } : {}),
    ...(typeof diff === 'string' ? { diff } : {}),
  }
}

function runFile(module: TestModule): RunFile {
  const suiteErrors = [...module.children.allSuites()].flatMap(suite => suite.errors())
  const diagnostic = module.diagnostic()
  return {
    file: module.relativeModuleId,
    ms: Math.round(diagnostic.collectDuration + diagnostic.setupDuration + diagnostic.duration),
    errors: [...module.errors(), ...suiteErrors].map(runError),
    tests: [...module.children.allTests()].map(test => {
      const result = test.result()
      const retries = test.diagnostic()?.retryCount ?? 0
      return { name: test.fullName, state: result.state, errors: (result.errors ?? []).map(runError), ...(retries > 0 ? { retries } : {}) }
    }),
  }
}

/**
 * A reporter beside vitest's own (vitest.config.ts): writes `.temp/vitest-last.json` and prints {@link lastRunTail}
 * after vitest's summary, so a failure is named even in a cut output and a run whose exit code a pipe ate.
 */
export class LastRunReporter implements Reporter {
  private vitest: Vitest | undefined
  private startedAt: number | undefined

  onInit(vitest: Vitest): void {
    this.vitest = vitest
  }

  onTestRunStart(): void {
    this.startedAt = performance.now()
  }

  onTestRunEnd(modules: ReadonlyArray<TestModule>, unhandled: ReadonlyArray<SerializedError>, reason: TestRunEndReason): void {
    if (this.vitest === undefined) return
    // Absent when no global setup ran: a run without test files.
    const queuedMs = this.vitest.getRootProject().getProvidedContext().queuedMs ?? 0
    const ms = this.startedAt === undefined ? undefined : Math.round(performance.now() - this.startedAt - queuedMs)
    const { sequencer, seed } = this.vitest.config.sequence
    const run: LastRun = { reason, files: modules.map(runFile), unhandled: unhandled.map(runError), ...(ms !== undefined ? { ms } : {}), queuedMs, ...(sequencer === SeededFiles ? { seed } : {}) }
    const path = join(this.vitest.config.root, LAST_RUN_REPORT)
    try {
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, `${JSON.stringify(lastRunReport(run, new Date().toISOString()), null, 2)}\n`)
    } catch (error) {
      this.vitest.logger.error(`vitest: the report ${LAST_RUN_REPORT} was not written: ${String(error)}`)
    }
    this.vitest.logger.log(['', ...lastRunTail(run, LAST_RUN_REPORT)].join('\n'))
  }
}
