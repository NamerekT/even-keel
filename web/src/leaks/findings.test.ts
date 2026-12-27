import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { DEFAULT_LEAK_NORMS, type LeaksInventory, type StatsLeaks } from '../../../src/stats/leaks.js'
import { setLanguage } from '../i18n/index.js'
import { findingRows, loadTokens, normText, pickProject } from './findings.js'

const leaks = (change: Partial<StatsLeaks> = {}): StatsLeaks => ({
  at: '2026-12-08T10:00:00Z',
  key: 'ABC',
  norms: DEFAULT_LEAK_NORMS,
  failed: {},
  start: { over: true, sessions: 165, median: 58_400 },
  reread: { over: true, reads: 1_240, repeats: 174, share: 14.03, files: [{ path: 'src/cart/Cart.tsx', repeats: 61 }] },
  loops: { over: true, count: 2, rows: [{ sessionId: 's1', task: 'ABC-205', title: null, brief: 'Bash npm run build', error: 'TS2322', times: 9, callId: 'c1' }] },
  ramp: { over: false, sessions: 96, count: 0, median: 54_700, rows: [] },
  overEstimate: {
    over: true, closed: 96, count: 6, waited: { count: 0, minutes: 0, rows: [] },
    rows: [{ task: 'ABC-205', title: null, estimateMin: 20, workMin: 74, waitMin: 12, ratio: 3.7, splitOffered: true, commands: [] }],
  },
  bigModel: { over: false, count: 0, cost: 0, limit: null, rows: [] },
  hooks: { over: true, tokens: 640, rows: [{ event: 'PostToolUse', text: '<ide_diagnostics>', firings: 1420, sessions: 88, tokens: 640, machines: ['pc'] }] },
  heavy: { over: true, calls: 4830, count: 51, tokens: 1_600_000, rows: [{ name: 'Bash', what: 'npm test', calls: 42, avgTokens: 34_100, maxTokens: 61_800, tokens: 1_432_200 }] },
  unused: { over: false, sessions: 165, count: 0, rows: [], postponed: [], kept: [] },
  ...change,
})

const rowsOf = (value: StatsLeaks, names: Record<string, string> = {}) => findingRows(value, null, names)

const inventory = (change: Partial<LeaksInventory> = {}): LeaksInventory => ({
  at: '2026-12-08T10:00:00Z',
  norms: DEFAULT_LEAK_NORMS,
  machines: ['hub', 'pc'],
  missing: [],
  instructions: {
    over: true,
    bytes: 18_900,
    rows: [{ kind: 'memory', name: 'MEMORY.md', bytes: 18_900, machines: ['pc'], sections: [{ title: 'Rules', bytes: 9_000 }, { title: '', bytes: 400 }] }],
  },
  hooks: [
    { level: 'user', event: 'PreToolUse', matcher: 'Bash', command: 'guard', machines: null },
    { level: 'project', event: 'Stop', matcher: null, command: 'notify', machines: ['pc'] },
  ],
  start: { machine: 'hub', sessionId: 's9', at: '2026-12-08T09:00:00Z', tokens: 52_300, parts: [] },
  bigFiles: { over: true, count: 2, tally: false, rows: [{ path: 'src/cart/Cart.tsx', lines: 1_420, reads: null, tokens: null }] },
  servers: {},
  ...change,
})

beforeAll(() => setLanguage('en'))
afterAll(() => setLanguage('en'))

describe('findingRows with what the machines tell', () => {
  it('shows only its own findings without Tally, the newest start and the hooks set up among them', () => {
    const rows = findingRows(null, inventory(), { pc: 'Workstation' })
    expect(rows.map((row) => [row.id, row.over])).toEqual([
      ['start', true],
      ['instructions', true],
      ['hooks', false],
      ['bigFiles', true],
    ])
    const byId = Object.fromEntries(rows.map((row) => [row.id, row]))
    expect([byId.start!.value, byId.hooks!.value, byId.instructions!.value]).toEqual(['52k', '1', '18.9 KB'])
    expect(byId.instructions!.line).toEqual([{ code: 'MEMORY.md' }, ' — memory; section "Rules" takes the most room.', ' ', { accent: 'only Workstation', tip: expect.any(String) }])
    expect(byId.bigFiles!.line).toEqual([{ code: 'src/cart/Cart.tsx' }, ' — 1420 lines.'])
  })

  it("adds its own findings to Tally's in the page's order, and the reads of a big file with Tally", () => {
    const read = inventory({ bigFiles: { over: true, count: 1, tally: true, rows: [{ path: 'src/a.ts', lines: 900, reads: 6, tokens: 21_000 }] } })
    const rows = findingRows(leaks(), read)
    expect(rows.map((row) => row.id)).toEqual(['start', 'unused', 'instructions', 'hooks', 'reread', 'ramp', 'loops', 'heavy', 'bigFiles', 'overEstimate', 'bigModel'])
    expect(rows.find((row) => row.id === 'start')!.value).toBe('58k')
    expect(rows.find((row) => row.id === 'bigFiles')!.line).toEqual([{ code: 'src/a.ts' }, ' — 900 lines, read 6 times, ≈21k.'])
  })

  it('says CLAUDE.md has no data when no machine has one', () => {
    const rows = findingRows(null, inventory({ instructions: { over: false, bytes: null, rows: [] }, start: null }))
    expect(rows.filter((row) => row.noData).map((row) => row.id)).toEqual(['start', 'instructions'])
  })
})

describe('findingRows', () => {
  it('keeps the page order and marks each finding over its norm or not', () => {
    const rows = rowsOf(leaks())
    expect(rows.map((row) => [row.id, row.over])).toEqual([
      ['start', true],
      ['unused', false],
      ['hooks', true],
      ['reread', true],
      ['ramp', false],
      ['loops', true],
      ['heavy', true],
      ['overEstimate', true],
      ['bigModel', false],
    ])
  })

  it('gives tokens estimated from characters as approximate, and names the machine a hook is only on', () => {
    const byId = Object.fromEntries(rowsOf(leaks(), { pc: 'Workstation' }).map((row) => [row.id, row]))
    expect([byId.hooks!.value, byId.hooks!.caption]).toEqual(['≈640', 'per message'])
    expect(byId.hooks!.line).toEqual([{ code: 'PostToolUse' }, ' hook added this text 1420 times in the period.', ' ', { accent: 'only Workstation', tip: expect.any(String) }])
    expect([byId.heavy!.value, byId.heavy!.caption]).toEqual(['51', 'calls over 20k'])
    expect(byId.heavy!.line).toEqual([{ code: 'npm test' }, ' returns ≈34k on average.'])
  })

  it('says a hook finding has no data when no hook added text, and names no machine for a hook on every one', () => {
    const rows = rowsOf(leaks({
      hooks: { over: false, tokens: null, rows: [] },
      heavy: { over: false, calls: 0, count: 0, tokens: 0, rows: [] },
    }))
    expect(rows.filter((row) => row.noData).map((row) => row.id)).toEqual(['hooks', 'heavy'])
    const everywhere = rowsOf(leaks({ hooks: { over: true, tokens: 640, rows: [{ event: 'Stop', text: 'x', firings: 2, sessions: 1, tokens: 640, machines: null }] } }))
    expect(everywhere.find((row) => row.id === 'hooks')!.line).toEqual([{ code: 'Stop' }, ' hook added this text 2 times in the period.'])
  })

  it('shows the figure each finding is judged by, against its norm', () => {
    const byId = Object.fromEntries(rowsOf(leaks()).map((row) => [row.id, row]))
    expect([byId.start!.value, byId.start!.caption]).toEqual(['58k', 'norm 40k'])
    expect([byId.reread!.value, byId.reread!.caption]).toEqual(['14%', '174 of 1240'])
    expect([byId.loops!.value, byId.loops!.caption]).toEqual(['2', 'series 3 times in a row or more'])
    expect([byId.overEstimate!.value, byId.overEstimate!.caption]).toEqual(['6', 'of 96 tasks'])
  })

  it('names the worst case in the line, a command as code without its tool', () => {
    const byId = Object.fromEntries(rowsOf(leaks()).map((row) => [row.id, row]))
    expect(byId.loops!.line).toEqual([{ code: 'npm run build' }, ' failed 9 times in a row with the same error.'])
    expect(byId.reread!.line[0]).toEqual({ code: 'src/cart/Cart.tsx' })
    expect(byId.overEstimate!.line).toEqual([{ task: 'ABC-205' }, ': estimated 20 min, worked 1 h 14 min.', ' ', { accent: 'A split was offered.', tip: expect.any(String) }])
  })

  it('counts the tasks over the estimate only by waiting when none is by its work, and names the longest wait', () => {
    const row = { task: 'ABC-206', title: null, estimateMin: 10, workMin: 9, waitMin: 68, ratio: 0.9, splitOffered: false, commands: [] }
    const waited = { count: 35, minutes: 1_132, rows: [row] }
    const found = (overEstimate: StatsLeaks['overEstimate']) => rowsOf(leaks({ overEstimate })).find((each) => each.id === 'overEstimate')!
    expect(found({ over: true, closed: 658, count: 0, rows: [], waited })).toMatchObject({
      over: true, value: '35', caption: 'of 658 tasks, by waiting', line: [{ task: 'ABC-206' }, ': estimated 10 min, waited for commands 1 h 08 min.'],
    })
    expect(found({ ...leaks().overEstimate, waited })).toMatchObject({ value: '6', caption: 'of 96 tasks' })
  })

  it("names the longest ramp-up's task as a link's part, and a session without a task as text", () => {
    const lineOf = (task: string | null) =>
      rowsOf(leaks({ ramp: { over: true, sessions: 9, count: 1, median: 50_000, rows: [{ sessionId: 's1', task, title: null, tokens: 138_000 }] } })).find((row) => row.id === 'ramp')!.line
    expect(lineOf('ABC-205')).toEqual(['Longest — ', { task: 'ABC-205' }, ': 138k of context before the first edit.'])
    expect(lineOf(null)).toEqual(['Longest — a session without a task: 138k of context before the first edit.'])
  })

  it('says a finding has no data rather than calling it within the norm', () => {
    const rows = rowsOf(leaks({ start: { over: false, sessions: 0, median: null }, reread: { over: false, reads: 0, repeats: 0, share: null, files: [] } }))
    expect(rows.filter((row) => row.noData).map((row) => row.id)).toEqual(['start', 'reread'])
  })
})

describe('the "Connected but barely used" finding', () => {
  const unused: StatsLeaks['unused'] = {
    over: true,
    sessions: 165,
    count: 2,
    rows: [
      { kind: 'skill', name: 'video-planner', sessions: 165, called: 0, recountFrom: null },
      { kind: 'mcp', name: 'docs-search', sessions: 165, called: 1, recountFrom: null },
    ],
    postponed: [],
    kept: [],
  }
  const parts: NonNullable<LeaksInventory['start']>['parts'] = [
    { kind: 'mcp', tokens: 12_000, items: [{ name: 'docs-search', tokens: 6_200 }, { name: 'tasks', tokens: 5_800 }] },
    { kind: 'skills', tokens: 1_500, items: [{ name: 'video-planner', tokens: 1_100 }, { name: 'docs-search', tokens: 400 }] },
  ]

  it('counts the rows and gives what they take at the start, a skill and a server by their own parts', () => {
    const start = { machine: 'hub', sessionId: 's9', at: '2026-12-08T09:00:00Z', tokens: 52_300, parts }
    const row = findingRows(leaks({ unused }), inventory({ start })).find((each) => each.id === 'unused')!
    expect([row.over, row.value, row.caption]).toEqual([true, '2', 'take ≈7k'])
    expect(row.line).toEqual([{ code: 'video-planner' }, ' is in 165 sessions and was never called.'])
    expect(loadTokens(start, 'mcp', 'docs-search')).toBe(6_200)
    expect(loadTokens(start, 'skill', 'tasks')).toBeNull()
  })

  it('names the norm when the start breakdown is unknown, and has no data without sessions', () => {
    const row = findingRows(leaks({ unused }), null).find((each) => each.id === 'unused')!
    expect(row.caption).toBe('called in under 5% of sessions')
    const none = findingRows(leaks({ unused: { ...unused, over: false, sessions: 0, count: 0, rows: [] } }), null).find((each) => each.id === 'unused')!
    expect(none.noData).toBe(true)
  })
})

describe('normText', () => {
  it('writes a norm in its unit', () => {
    expect(normText('startTokens', 40_000)).toBe('40k')
    expect(normText('rereadShare', 10)).toBe('10%')
    expect(normText('overEstimate', 2.5)).toBe('×2.5')
    expect(normText('smallTaskMinutes', 10)).toBe('10 min')
    expect(normText('loopRepeats', 3)).toBe('3')
    expect(normText('hookTokens', 500)).toBe('500')
    expect(normText('heavyTokens', 20_000)).toBe('20k')
    expect(normText('instructionBytes', 13_000)).toBe('13 KB')
    expect(normText('fileLines', 800)).toBe('800')
    expect(normText('unusedShare', 5)).toBe('5%')
  })
})

describe('pickProject', () => {
  const projects = ['p-test', 'p-one', 'p-two']
  const tests = new Set(['p-test'])

  it('takes the stored project while it is still there and shown', () => {
    expect(pickProject(projects, tests, false, 'p-two')).toBe('p-two')
    expect(pickProject(projects, tests, false, 'p-gone')).toBe('p-one')
  })

  it('passes over a test project unless test projects are shown', () => {
    expect(pickProject(projects, tests, false, 'p-test')).toBe('p-one')
    expect(pickProject(projects, tests, true, 'p-test')).toBe('p-test')
    expect(pickProject(['p-test'], tests, false, null)).toBeNull()
  })
})
