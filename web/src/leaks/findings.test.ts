import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { DEFAULT_LEAK_NORMS, type StatsLeaks } from '../../../src/stats/leaks.js'
import { setLanguage } from '../i18n/index.js'
import { findingRows, normText, pickProject } from './findings.js'

const leaks = (change: Partial<StatsLeaks> = {}): StatsLeaks => ({
  at: '2026-12-08T10:00:00Z',
  key: 'ABC',
  norms: DEFAULT_LEAK_NORMS,
  start: { over: true, sessions: 165, median: 58_400 },
  reread: { over: true, reads: 1_240, repeats: 174, share: 14.03, files: [{ path: 'src/cart/Cart.tsx', repeats: 61 }] },
  loops: { over: true, count: 2, rows: [{ sessionId: 's1', task: 'ABC-205', brief: 'Bash npm run build', error: 'TS2322', times: 9 }] },
  ramp: { over: false, sessions: 96, count: 0, median: 54_700, rows: [] },
  overEstimate: { over: true, closed: 96, count: 6, rows: [{ task: 'ABC-205', title: null, estimateMin: 20, activeMin: 74, ratio: 3.7, splitOffered: true }] },
  bigModel: { over: false, count: 0, cost: 0, limit: null, rows: [] },
  hooks: { over: true, tokens: 640, rows: [{ event: 'PostToolUse', text: '<ide_diagnostics>', firings: 1420, sessions: 88, tokens: 640, machines: ['pc'] }] },
  heavy: { over: true, calls: 4830, count: 51, tokens: 1_600_000, rows: [{ name: 'Bash', what: 'npm test', calls: 42, avgTokens: 34_100, maxTokens: 61_800, tokens: 1_432_200 }] },
  ...change,
})

beforeAll(() => setLanguage('en'))
afterAll(() => setLanguage('en'))

describe('findingRows', () => {
  it('keeps the page order and marks each finding over its norm or not', () => {
    const rows = findingRows(leaks())
    expect(rows.map((row) => [row.id, row.over])).toEqual([
      ['start', true],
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
    const byId = Object.fromEntries(findingRows(leaks(), { pc: 'Workstation' }).map((row) => [row.id, row]))
    expect([byId.hooks!.value, byId.hooks!.caption]).toEqual(['≈640', 'per message'])
    expect(byId.hooks!.line).toEqual([{ code: 'PostToolUse' }, ' hook added this text 1420 times in the period.', ' ', { accent: 'only Workstation', tip: expect.any(String) }])
    expect([byId.heavy!.value, byId.heavy!.caption]).toEqual(['51', 'calls over 20k'])
    expect(byId.heavy!.line).toEqual([{ code: 'npm test' }, ' returns ≈34k on average.'])
  })

  it('says a hook finding has no data when no hook added text, and names no machine for a hook on every one', () => {
    const rows = findingRows(leaks({
      hooks: { over: false, tokens: null, rows: [] },
      heavy: { over: false, calls: 0, count: 0, tokens: 0, rows: [] },
    }))
    expect(rows.filter((row) => row.noData).map((row) => row.id)).toEqual(['hooks', 'heavy'])
    const everywhere = findingRows(leaks({ hooks: { over: true, tokens: 640, rows: [{ event: 'Stop', text: 'x', firings: 2, sessions: 1, tokens: 640, machines: null }] } }))
    expect(everywhere.find((row) => row.id === 'hooks')!.line).toEqual([{ code: 'Stop' }, ' hook added this text 2 times in the period.'])
  })

  it('shows the figure each finding is judged by, against its norm', () => {
    const byId = Object.fromEntries(findingRows(leaks()).map((row) => [row.id, row]))
    expect([byId.start!.value, byId.start!.caption]).toEqual(['58k', 'norm 40k'])
    expect([byId.reread!.value, byId.reread!.caption]).toEqual(['14%', '174 of 1240'])
    expect([byId.loops!.value, byId.loops!.caption]).toEqual(['2', 'series 3 times in a row or more'])
    expect([byId.overEstimate!.value, byId.overEstimate!.caption]).toEqual(['6', 'of 96 tasks'])
  })

  it('names the worst case in the line, a command as code without its tool', () => {
    const byId = Object.fromEntries(findingRows(leaks()).map((row) => [row.id, row]))
    expect(byId.loops!.line).toEqual([{ code: 'npm run build' }, ' failed 9 times in a row with the same error.'])
    expect(byId.reread!.line[0]).toEqual({ code: 'src/cart/Cart.tsx' })
    expect(byId.overEstimate!.line).toEqual(['ABC-205: estimated 20 min, took 1 h 14 min.', ' ', { accent: 'A split was offered.', tip: expect.any(String) }])
  })

  it('says a finding has no data rather than calling it within the norm', () => {
    const rows = findingRows(leaks({ start: { over: false, sessions: 0, median: null }, reread: { over: false, reads: 0, repeats: 0, share: null, files: [] } }))
    expect(rows.filter((row) => row.noData).map((row) => row.id)).toEqual(['start', 'reread'])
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
