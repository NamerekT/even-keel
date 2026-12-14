import { describe, expect, it } from 'vitest'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import { checkBlocks, checkRuns, withEnded, type FeedChecks } from './checkRuns.js'

const call = (tool: string, minute: number, detail: string, extra: Partial<FeedLine> = {}): FeedLine => ({
  at: `2026-01-01T10:${String(minute).padStart(2, '0')}:00.000Z`,
  kind: 'tool',
  text: `Bash ${detail}`,
  tool,
  detail,
  ...extra,
})

const lines0 = (minute: number) => `2026-01-01T10:${String(minute).padStart(2, '0')}:00.000Z`

const checks: FeedChecks = {
  'npm test': { kinds: ['test'], runners: [] },
  'npm run verify': { kinds: ['types', 'test'], runners: ['tsc-types', 'vitest'] },
  'npx vitest run src/e2e 2>&1 | tail': { kinds: ['e2e'], runners: ['vitest'] },
}

describe('checkRuns', () => {
  it('makes a run of each kind of a check call, none of other calls', () => {
    const lines = [
      call('a', 1, 'git status', { took: 100, ended: { failed: false } }),
      call('b', 2, 'npm run verify', { took: 9_000, ended: { failed: true, tail: 'error TS1' } }),
    ]
    expect(checkRuns(lines, checks, null)).toEqual([
      { tool: 'b', at: lines[1]!.at, command: 'npm run verify', kind: 'types', outcome: 'failed', took: 9_000, tail: 'error TS1' },
      { tool: 'b', at: lines[1]!.at, command: 'npm run verify', kind: 'test', outcome: 'failed', took: 9_000, tail: 'error TS1' },
    ])
  })

  it("takes a feed read before calls kept their end by its failed line, or its time alone", () => {
    const lines: FeedLine[] = [
      call('a', 1, 'npm test', { took: 4_000 }),
      { at: lines0(1), kind: 'failed', text: 'Exit code 1\nFAIL a.test.ts', tool: 'a' },
      call('b', 2, 'npm test', { took: 4_000 }),
    ]
    const runs = checkRuns(lines, checks, null)
    expect(runs.map((run) => [run.outcome, run.tail])).toEqual([['failed', 'Exit code 1\nFAIL a.test.ts'], ['passed', undefined]])
  })

  it('takes a run the user stopped for one with no outcome, not a failed one (BTN-2129)', () => {
    const lines: FeedLine[] = [
      call('a', 1, 'npm test', { took: 4_000, ended: { failed: true, tail: 'Exit code 1' } }),
      { at: lines0(1), kind: 'stopped', text: '', tool: 'a' },
    ]
    expect(checkRuns(lines, checks, null).map((run) => run.outcome)).toEqual(['unknown'])
  })

  it('reads a piped run by its summary line', () => {
    const lines = [call('a', 1, 'npx vitest run src/e2e 2>&1 | tail', { took: 9_000, ended: { failed: false, tail: 'Tests  2 failed' } })]
    expect(checkRuns(lines, checks, null)[0]!.outcome).toBe('failed')
  })

  it("runs while it is the turn's call, is unknown once the turn left it without an end", () => {
    const open = call('a', 1, 'npm test')
    expect(checkRuns([open], checks, 'Bash npm test')[0]!.outcome).toBe('running')
    expect(checkRuns([open], checks, null)[0]!.outcome).toBe('unknown')
    expect(checkRuns([open, call('b', 2, 'git status')], checks, 'Bash npm test')[0]!.outcome).toBe('unknown')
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
    const blocks = checkBlocks(checkRuns(lines, checks, 'Bash npx vitest run src/e2e 2>&1 | tail'))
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
  })
})
