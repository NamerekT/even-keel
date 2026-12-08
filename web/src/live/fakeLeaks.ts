import type { EvenKeelState } from '../../../src/state.js'
import { DEFAULT_LEAK_NORMS, isLeakNorm, LEAK_NORM_LIMITS, type LeakNormKey, type LeakNorms, type LeaksQuery, type StatsLeaks } from '../../../src/stats/leaks.js'
import type { StatsAnswer } from '../../../src/stats/model.js'
import { fail } from '../../../src/notice/notice.js'
import { dayCount } from '../stats/period.js'
import { failure } from './fakeStats.js'

/** The norms a project ends up with in the fake: its own over the shared ones. */
export function fakeLeakNorms(state: EvenKeelState | null, project: string): LeakNorms {
  const shared = state?.config.shared.stats.leaks ?? DEFAULT_LEAK_NORMS
  return { ...shared, ...state?.config.projects[project]?.ownLeaks }
}

/** `?stats=empty` or a project without sessions: nothing above any norm. */
export function fakeLeaks(mode: string | null, query: LeaksQuery, key: string, norms: LeakNorms): StatsAnswer<StatsLeaks> {
  const failed = failure<StatsLeaks>(mode)
  if (failed !== null) return failed
  // A shorter period has fewer of everything; the medians and shares stay.
  const scale = Math.min(1, dayCount(query) / 30)
  const quiet = mode === 'empty' || key === 'OPS'
  // A quiet project has as many sessions, reads and tasks; only its findings stay under the norms.
  const count = (n: number) => Math.max(1, Math.round(n * scale))
  const startMedian = quiet ? 21_000 : 58_400
  const share = quiet ? 2 : 14
  const loops = quiet ? [] : [
    { sessionId: 'f1a2b3c4-0001', task: `${key}-205`, brief: 'Bash npm run build', error: "src/cart/Cart.tsx(214,7): error TS2322: Type 'string' is not assignable to type 'number'.", times: 9 },
    { sessionId: 'f1a2b3c4-0002', task: `${key}-198`, brief: 'Bash npm test -- cart', error: 'Error: Cannot find module ./fixtures/cart.json', times: 4 },
    { sessionId: 'f1a2b3c4-0003', task: null, brief: 'Read src/cart/legacy.ts', error: 'File does not exist.', times: 2 },
  ].filter((row) => row.times >= norms.loopRepeats)
  const ramps = quiet ? [] : [
    { sessionId: 'f1a2b3c4-0001', task: `${key}-205`, tokens: 138_200 },
    { sessionId: 'f1a2b3c4-0004', task: `${key}-211`, tokens: 104_900 },
    { sessionId: 'f1a2b3c4-0005', task: `${key}-187`, tokens: 91_300 },
    { sessionId: 'f1a2b3c4-0006', task: `${key}-190`, tokens: 61_000 },
  ].filter((row) => row.tokens > norms.rampTokens)
  const overRows = quiet ? [] : [
    { task: `${key}-205`, title: 'Cart: recalculate discounts on quantity change', estimateMin: 20, activeMin: 74, ratio: 3.7, splitOffered: true },
    { task: `${key}-199`, title: 'Checkout: show the delivery date', estimateMin: 15, activeMin: 52, ratio: 3.47, splitOffered: false },
    { task: `${key}-176`, title: 'Search: highlight the matched words', estimateMin: 10, activeMin: 31, ratio: 3.1, splitOffered: false },
  ].filter((row) => row.ratio >= norms.overEstimate)
  const bigRows = quiet ? [] : [
    { task: `${key}-214`, title: 'Fix a typo in the footer', estimateMin: 5, model: 'claude-opus-5-5', effort: 'xhigh', cost: 2.84, limit: 0.9 },
    { task: `${key}-212`, title: 'Rename the cart badge class', estimateMin: 5, model: 'claude-opus-5-5', effort: 'high', cost: 1.97, limit: 0.6 },
    { task: `${key}-207`, title: 'Bump a dev dependency', estimateMin: 10, model: 'claude-opus-5-5', effort: 'high', cost: 4.12, limit: 1.3 },
  ].filter((row) => row.estimateMin <= norms.smallTaskMinutes)
  const cost = bigRows.reduce((sum, row) => sum + row.cost, 0)
  const limit = bigRows.reduce((sum, row) => sum + (row.limit ?? 0), 0)
  const reads = count(1_240)
  const hookRows = [
    { event: 'PostToolUse', text: '<ide_diagnostics>src/cart/Cart.tsx: 3 problems — Type "string" is not assignable to type "number" (214:7); unused import (3:1); missing return type (88:3)</ide_diagnostics>', firings: count(1_420), sessions: count(88), tokens: quiet ? 120 : 640, machines: quiet ? null : ['pc'] },
    { event: 'UserPromptSubmit', text: 'Context is now ~151k tokens: make a checkpoint before the next loop of checks.', firings: count(310), sessions: count(97), tokens: 220, machines: null },
  ]
  const heavyRows = quiet ? [] : [
    { name: 'Bash', what: 'npm test', calls: count(42), avgTokens: 34_100, maxTokens: 61_800, tokens: count(42) * 34_100 },
    { name: 'Bash', what: 'npm run build', calls: count(9), avgTokens: 23_400, maxTokens: 28_000, tokens: count(9) * 23_400 },
    { name: 'Read', what: 'Read src/cart/legacy.ts', calls: count(6), avgTokens: 21_200, maxTokens: 21_200, tokens: count(6) * 21_200 },
  ].filter((row) => row.maxTokens > norms.heavyTokens)
  const heavyCount = heavyRows.reduce((sum, row) => sum + row.calls, 0)
  return {
    state: 'ok',
    data: {
      at: new Date().toISOString(),
      key,
      norms,
      start: { over: startMedian > norms.startTokens, sessions: count(165), median: startMedian },
      reread: {
        over: share > norms.rereadShare,
        reads,
        repeats: Math.round((reads * share) / 100),
        share,
        files: quiet ? [] : [
          { path: 'src/cart/Cart.tsx', repeats: count(61) },
          { path: 'src/api/client.ts', repeats: count(38) },
          { path: 'docs/checkout.md', repeats: count(22) },
        ],
      },
      loops: { over: loops.length > 0, count: loops.length, rows: loops },
      ramp: { over: ramps.length > 0, sessions: count(96), count: ramps.length, median: quiet ? 32_000 : 54_700, rows: ramps },
      overEstimate: { over: overRows.length > 0, closed: count(96), count: overRows.length, rows: overRows },
      bigModel: { over: bigRows.length > 0, count: bigRows.length, cost, limit: bigRows.length === 0 ? null : limit, rows: bigRows },
      hooks: { over: hookRows[0]!.tokens > norms.hookTokens, tokens: hookRows[0]!.tokens, rows: hookRows },
      heavy: { over: heavyRows.length > 0, calls: count(4_830), count: heavyCount, tokens: heavyRows.reduce((sum, row) => sum + row.tokens, 0), rows: heavyRows },
    },
  }
}

/** `leaks/norms`: the project's own norms, `null` — back to the shared one. */
export function fakeLeaksCommand(state: EvenKeelState, name: string, body: Record<string, unknown>): EvenKeelState | null {
  if (name !== 'leaks/norms') return null
  const project = String(body.project)
  const form = state.config.projects[project]
  if (form === undefined) return state
  const own: Partial<LeakNorms> = { ...form.ownLeaks }
  for (const [key, value] of Object.entries(body.values as Record<string, number | null>)) {
    if (value === null) delete own[key as LeakNormKey]
    else if (isLeakNorm(key, value)) own[key as LeakNormKey] = value
    else throw fail('config.leakNorm', { where: `${project}.${key}`, value: JSON.stringify(value), ...LEAK_NORM_LIMITS[key as LeakNormKey] })
  }
  const leaks = { ...(state.config.shared.stats.leaks ?? DEFAULT_LEAK_NORMS), ...own }
  return { ...state, config: { ...state.config, projects: { ...state.config.projects, [project]: { ...form, ownLeaks: own, leaks } } } }
}
