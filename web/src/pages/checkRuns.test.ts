import { describe, expect, it } from 'vitest'
import { checkOf } from '../../../src/sessions/checks.js'
import type { FeedLine, RunningCommand } from '../../../src/sessions/feed.js'
import { checkBlocks, checkRuns, withEnded, type FeedChecks, type RunsNow } from './checkRuns.js'

const now = (call: string): RunsNow => ({ live: true, turning: true, call })
const IDLE: RunsNow = { live: true, turning: false, call: null }

const call = (tool: string, minute: number, detail: string, extra: Partial<FeedLine> = {}): FeedLine => ({
  at: `2026-01-01T10:${String(minute).padStart(2, '0')}:00.000Z`,
  kind: 'tool',
  text: `Bash ${detail}`,
  tool,
  detail,
  ...extra,
})

const lines0 = (minute: number) => `2026-01-01T10:${String(minute).padStart(2, '0')}:00.000Z`

const scripts = { test: 'vitest run', verify: 'tsc --noEmit && vitest run' }
const checks: FeedChecks = Object.fromEntries(
  ['npm test', 'npm run verify', 'npx vitest run src/e2e 2>&1 | tail'].map((command) => [command, checkOf(command, { checks: [], scripts })!]),
)

describe('checkRuns', () => {
  it('makes a run of each kind of a check call with an outcome of its own (BTN-2418), none of other calls', () => {
    const lines = [
      call('a', 1, 'git status', { took: 100, ended: { failed: false } }),
      call('b', 2, 'npm run verify', { took: 9_000, ended: { failed: true, tail: 'error TS1:' } }),
    ]
    expect(checkRuns(lines, checks, IDLE)).toEqual([
      { tool: 'b', at: lines[1]!.at, command: 'npm run verify', shown: ['npm run verify'], kind: 'types', outcome: 'failed', took: 9_000, tail: 'error TS1:' },
      { tool: 'b', at: lines[1]!.at, command: 'npm run verify', shown: ['npm run verify'], kind: 'test', outcome: 'unknown', took: 9_000, tail: 'error TS1:' },
    ])
  })

  it('shows of a command only the runs of the kind, each once, and the whole command where the service told none (BTN-2506)', () => {
    const command = 'npx tsc --noEmit; npx vitest run a 2>&1 | tail -5; npx vitest run b; npx vitest run a'
    const own = './scripts/ci.sh | tail'
    const told: FeedChecks = { [command]: checkOf(command, { checks: [] })!, [own]: checkOf(own, { checks: [own] })! }
    const runs = checkRuns([call('a', 1, command), call('b', 2, own)], told, IDLE)
    expect(runs.map(({ kind, shown }) => [kind, shown])).toEqual([
      ['types', ['npx tsc --noEmit']],
      ['test', ['npx vitest run a', 'npx vitest run b']],
      ['check', [own]],
    ])
    expect(new Set(runs.map((run) => run.command))).toEqual(new Set([command, own]))
  })

  it("takes a feed read before calls kept their end by its failed line, or its time alone", () => {
    const lines: FeedLine[] = [
      call('a', 1, 'npm test', { took: 4_000 }),
      { at: lines0(1), kind: 'failed', text: 'Exit code 1\nFAIL a.test.ts', tool: 'a' },
      call('b', 2, 'npm test', { took: 4_000 }),
    ]
    const runs = checkRuns(lines, checks, IDLE)
    expect(runs.map((run) => [run.outcome, run.tail])).toEqual([['failed', 'Exit code 1\nFAIL a.test.ts'], ['passed', undefined]])
  })

  it('takes a run the user (BTN-2129) or the model stopped for a stopped one, not a failed one', () => {
    const lines: FeedLine[] = [
      call('a', 1, 'npm test', { took: 4_000, ended: { failed: true, tail: 'Exit code 1' } }),
      { at: lines0(1), kind: 'stopped', text: '', tool: 'a' },
      call('b', 2, 'npm test', { took: 4_000, ended: { failed: false, stopped: true } }),
    ]
    expect(checkRuns(lines, checks, IDLE).map((run) => run.outcome)).toEqual(['stopped', 'stopped'])
  })

  it('takes a run that ended by itself before the stop for what it ended with (BTN-2852)', () => {
    const lines: FeedLine[] = [
      call('a', 1, 'npm test', { took: 4_000, ended: { failed: false } }),
      { at: lines0(1), kind: 'stopped', text: '', tool: 'a' },
    ]
    expect(checkRuns(lines, checks, IDLE).map((run) => run.outcome)).toEqual(['passed'])
  })

  it('reads a piped run by its summary line', () => {
    const lines = [call('a', 1, 'npx vitest run src/e2e 2>&1 | tail', { took: 9_000, ended: { failed: false, tail: 'Tests  2 failed' } })]
    expect(checkRuns(lines, checks, IDLE)[0]!.outcome).toBe('failed')
  })

  it("runs while it is the turn's call, is unknown once the turn left it without an end, where the commands are not told", () => {
    const open = call('a', 1, 'npm test')
    expect(checkRuns([open], checks, now('Bash npm test'))[0]!.outcome).toBe('running')
    expect(checkRuns([open], checks, IDLE)[0]!.outcome).toBe('unknown')
    expect(checkRuns([open, call('b', 2, 'git status')], checks, now('Bash npm test'))[0]!.outcome).toBe('unknown')
    expect(checkRuns([open], checks, { ...now('Bash npm test'), live: false })[0]!.outcome).toBe('unknown')
  })

  describe('by the running commands (BTN-2417)', () => {
    const lines = [call('a', 1, 'npm test'), call('b', 2, 'npm run verify'), call('c', 3, 'git status')]
    const outcomes = (commands: RunningCommand[], extra: Partial<RunsNow> = {}) =>
      Object.fromEntries(checkRuns(lines, checks, { live: true, turning: true, call: 'Bash git status', commands, ...extra }).map((run) => [run.tool, run.outcome]))

    it('a background run goes on during the turn and after it', () => {
      expect(outcomes([{ tool: 'a', background: 'b1' }])).toEqual({ a: 'running', b: 'unknown' })
      expect(outcomes([{ tool: 'a', background: 'b1' }], { turning: false, call: null })).toEqual({ a: 'running', b: 'unknown' })
    })

    it('two runs go side by side, with a later call beside them', () => {
      expect(outcomes([{ tool: 'a', background: 'b1' }, { tool: 'b' }, { tool: 'c' }])).toEqual({ a: 'running', b: 'running' })
    })

    it('a run the turn waited for is over with the turn', () => {
      expect(outcomes([{ tool: 'b' }], { turning: false })).toEqual({ a: 'unknown', b: 'unknown' })
    })

    it('nothing runs in a session that is gone', () => {
      expect(outcomes([{ tool: 'a', background: 'b1' }, { tool: 'b' }], { live: false })).toEqual({ a: 'unknown', b: 'unknown' })
    })
  })
})

describe('checkBlocks', () => {
  it('puts the failed kinds first, then the running ones, then by the first run', () => {
    const lines = [
      call('a', 1, 'npm test', { took: 1_000, ended: { failed: false } }),
      call('b', 2, 'npm run verify', { took: 1_000, ended: { failed: false } }),
      call('c', 3, 'npm test', { took: 1_000, ended: { failed: true } }),
      call('d', 4, 'npx vitest run src/e2e 2>&1 | tail'),
    ]
    const blocks = checkBlocks(checkRuns(lines, checks, now('Bash npx vitest run src/e2e 2>&1 | tail')))
    expect(blocks.map((block) => [block.kind, block.last.tool, block.runs.length])).toEqual([
      ['test', 'c', 3],
      ['e2e', 'd', 1],
      ['types', 'b', 1],
    ])
  })
})

describe('withEnded', () => {
  it('adds the late ends to the lines that have none, the same array when none is new', () => {
    const lines = [call('a', 1, 'npm test'), call('b', 2, 'npm test', { ended: { failed: false } })]
    const next = withEnded(lines, { a: { failed: true, tail: 'x' }, b: { failed: true } })
    expect(next.map((line) => line.ended)).toEqual([{ failed: true, tail: 'x' }, { failed: false }])
    expect(withEnded(next, { a: { failed: true, tail: 'x' } })).toBe(next)
    expect(withEnded(lines, undefined)).toBe(lines)
    // The output of an end told before comes with a later read (Copilot, BTN-2417).
    expect(withEnded(lines, { b: { failed: false, tail: 'y' } })[1]!.ended).toEqual({ failed: false, tail: 'y' })
  })
})
