import type { EvenKeelState } from '../../../src/state.js'
import {
  DEFAULT_LEAK_NORMS,
  isLeakNorm,
  LEAK_NORM_LIMITS,
  type HookConfigRow,
  type InstructionRow,
  type LeakApplyItem,
  type LeakChoice,
  type LoadKind,
  type UnusedLeak,
  type UnusedRow,
  POSTPONE_DAYS,
  type LeakNormKey,
  type LeakNorms,
  type LeaksInventory,
  type LeaksQuery,
  type OnlyOn,
  type OverEstimateRow,
  type StartPart,
  type StatsLeaks,
} from '../../../src/stats/leaks.js'
import type { StatsAnswer } from '../../../src/stats/model.js'
import { fail } from '../../../src/notice/notice.js'
import { dayCount } from '../stats/period.js'
import { failure } from './fakeStats.js'

/** The norms a project ends up with in the fake: its own over the shared ones. */
export function fakeLeakNorms(state: EvenKeelState | null, project: string): LeakNorms {
  const shared = state?.config.shared.stats.leaks ?? DEFAULT_LEAK_NORMS
  return { ...shared, ...state?.config.projects[project]?.ownLeaks }
}

/** A session of `fakeState.ts` whose chat opens, and one whose transcript is gone (`…999`). */
export const RAN = '00000000-0000-4000-8000-000000000104'
export const GONE = '00000000-0000-4000-8000-000000000999'
const LONG_TITLE = 'Sessions started in the background, with their folders, branches and accounts kept through a restart of the service'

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
    { sessionId: RAN, task: `${key}-4`, title: LONG_TITLE, brief: 'Bash npm run build', error: "src/cart/Cart.tsx(214,7): error TS2322: Type 'string' is not assignable to type 'number'.", times: 9, callId: 'toolu_fake_c4' },
    { sessionId: GONE, task: null, title: null, brief: 'Read src/cart/legacy.ts', error: 'File does not exist.', times: 4, callId: 'toolu_fake_c1' },
    { sessionId: RAN, task: `${key}-2`, title: 'Tasks read from the tracker', brief: 'Bash npm test -- cart', error: 'Error: Cannot find module ./fixtures/cart.json', times: 2, callId: 'toolu_fake_c7' },
  ].filter((row) => row.times >= norms.loopRepeats)
  const ramps = quiet ? [] : [
    { sessionId: RAN, task: `${key}-4`, title: LONG_TITLE, tokens: 138_200 },
    { sessionId: GONE, task: null, title: null, tokens: 104_900 },
    { sessionId: RAN, task: `${key}-2`, title: 'Tasks read from the tracker', tokens: 91_300 },
    { sessionId: RAN, task: `${key}-1`, title: 'Server frame', tokens: 61_000 },
  ].filter((row) => row.tokens > norms.rampTokens)
  // The tasks of the fake's own project: the first ran in two sessions, the second in one, the third in none it knows of.
  // `?stats=waited`: no task over the norm by its work, only by the wait for its commands.
  const estimated: OverEstimateRow[] = quiet ? [] : [
    { task: `${key}-4`, title: LONG_TITLE, estimateMin: 20, workMin: 74, waitMin: 12, ratio: 3.7, splitOffered: true, commands: [
      { command: 'npm test', times: 2, minutes: 12, sessionId: RAN, callId: 'toolu_fake_c4'},
    ] },
    { task: `${key}-6`, title: 'Project page', estimateMin: 15, workMin: 52, waitMin: 0, ratio: 3.47, splitOffered: false, commands: [] },
    { task: `${key}-1`, title: 'Server frame', estimateMin: 10, workMin: 9, waitMin: 68, ratio: 0.9, splitOffered: false, commands: [
      { command: 'npm test > .temp/full.log 2>&1; grep -E "^vitest:|Duration|failed" .temp/full.log | tail -20', times: 4, minutes: 41, sessionId: RAN, callId: 'toolu_fake_c7'},
      { command: 'npm run build', times: 6, minutes: 19, sessionId: RAN, callId: 'toolu_fake_c4'},
      { command: 'npm run typecheck', times: 3, minutes: 5, sessionId: RAN, callId: 'toolu_fake_missing'},
    ] },
  ]
  const overRows = mode === 'waited' ? [] : estimated.filter((row) => row.ratio >= norms.overEstimate)
  const waitedRows = estimated.filter((row) => row.ratio < norms.overEstimate && row.ratio + row.waitMin / row.estimateMin >= norms.overEstimate)
  const waited = { count: waitedRows.length, minutes: waitedRows.reduce((sum, row) => sum + row.waitMin, 0), rows: waitedRows }
  const bigRows = quiet ? [] : [
    { task: `${key}-4`, title: LONG_TITLE, estimateMin: 5, model: 'claude-opus-5-5', effort: 'xhigh', cost: 2.84, limit: 0.9 },
    { task: `${key}-6`, title: 'Project page', estimateMin: 5, model: 'claude-opus-5-5', effort: 'high', cost: 1.97, limit: 0.6 },
    { task: `${key}-1`, title: 'Server frame', estimateMin: 10, model: 'claude-opus-5-5', effort: 'high', cost: 4.12, limit: 1.3 },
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
  const unused = fakeUnused(query.project, quiet, count(165), norms)
  return {
    state: 'ok',
    data: {
      at: new Date().toISOString(),
      key,
      norms,
      failed: {},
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
      overEstimate: { over: overRows.length + waitedRows.length > 0, closed: count(96), count: overRows.length, rows: overRows, waited },
      bigModel: { over: bigRows.length > 0, count: bigRows.length, cost, limit: bigRows.length === 0 ? null : limit, rows: bigRows },
      hooks: { over: hookRows[0]!.tokens > norms.hookTokens, tokens: hookRows[0]!.tokens, rows: hookRows },
      heavy: { over: heavyRows.length > 0, calls: count(4_830), count: heavyCount, tokens: heavyRows.reduce((sum, row) => sum + row.tokens, 0), rows: heavyRows },
      unused,
    },
  }
}

/** The fake's postponed and kept items by project: `leaks/apply` writes them, `leaks/return` drops them. */
const fakeChoices = new Map<string, LeakChoice[]>()

export const fakeLeakChoices = (): Record<string, LeakChoice[]> => Object.fromEntries([...fakeChoices].filter(([, list]) => list.length > 0))

/** Two MCP servers and a skill hardly called; a chosen one leaves the rows, a postponed one goes to `postponed`. */
function fakeUnused(project: string, quiet: boolean, sessions: number, norms: LeakNorms): UnusedLeak {
  const choices = fakeChoices.get(project) ?? []
  const chosen = (kind: LoadKind, name: string) => choices.some((choice) => choice.kind === kind && choice.name === name)
  const rows: UnusedRow[] = quiet ? [] : ([
    { kind: 'skill', name: 'video-planner', sessions, called: 0, recountFrom: null },
    { kind: 'mcp', name: 'docs-search', sessions, called: Math.min(1, sessions), recountFrom: null },
    { kind: 'mcp', name: 'browser', sessions: Math.round(sessions * 2.5), called: Math.round(sessions / 18), recountFrom: null },
  ] satisfies UnusedRow[]).filter((row) => !chosen(row.kind, row.name) && (row.called * 100) / row.sessions < norms.unusedShare)
  const postponed = choices.filter((choice) => choice.choice === 'postpone').map((choice) => ({ kind: choice.kind, name: choice.name, at: choice.at, until: new Date(Date.parse(choice.at) + POSTPONE_DAYS * 86_400_000).toISOString() }))
  const kept = choices.filter((choice) => choice.choice === 'keep').map(({ kind, name, at }) => ({ kind, name, at }))
  return { over: rows.length > 0, sessions, count: rows.length, rows, postponed, kept }
}

/** `leaks/apply` and `leaks/return` in the fake: the choices kept here, the state's `leakChoices` from them. */
function fakeChoiceCommand(state: EvenKeelState, name: string, body: Record<string, unknown>): EvenKeelState | null {
  const project = String(body.project)
  const list = (fakeChoices.get(project) ?? []).slice()
  const drop = (kind: LoadKind, item: string) => list.splice(0, list.length, ...list.filter((choice) => choice.kind !== kind || choice.name !== item))
  if (name === 'leaks/apply') {
    for (const item of body.items as LeakApplyItem[]) {
      drop(item.kind, item.name)
      list.push({ kind: item.kind, name: item.name, choice: item.action, at: new Date().toISOString() })
    }
  } else if (name === 'leaks/return') drop(body.kind as LoadKind, String(body.name))
  else return null
  fakeChoices.set(project, list)
  return { ...state, leakChoices: fakeLeakChoices() }
}

/**
 * What the machines tell (BTN-2031): two of them when the fake has machines, the second without a memory file and with
 * a hook of its own; Tally off — every big file, not only those read. A quiet project stays under the norms.
 */
export function fakeLeaksInventory(mode: string | null, key: string, norms: LeakNorms, machineIds: string[]): StatsAnswer<LeaksInventory> {
  const tally = failure(mode) === null
  const quiet = mode === 'empty' || key === 'OPS'
  const machines = machineIds.length === 0 ? ['own'] : machineIds.slice(0, 2)
  const only = (machine: string): OnlyOn => (machines.length > 1 ? [machine] : null)
  const sections = (pairs: [string, number][]) => pairs.map(([title, bytes]) => ({ title, bytes }))
  const instructions: InstructionRow[] = [
    { kind: 'project', name: 'CLAUDE.md', bytes: quiet ? 6_400 : 18_900, machines: null, sections: sections([['Traps', quiet ? 2_100 : 7_400], ['Stack', 3_200], ['Tests', 2_600], ['Tasks', 1_900]]) },
    { kind: 'memory', name: 'MEMORY.md', bytes: quiet ? 3_100 : 14_200, machines: only(machines[0]!), sections: sections([['', quiet ? 3_100 : 14_200]]) },
    { kind: 'user', name: 'CLAUDE.md', bytes: 4_800, machines: null, sections: sections([['Rules', 3_000], ['Subagents', 1_100], ['Tracker', 700]]) },
  ].sort((a, b) => b.bytes - a.bytes) as InstructionRow[]
  const hooks: HookConfigRow[] = [
    { level: 'project', event: 'PostToolUse', matcher: 'Edit|Write', command: 'node scripts/lint-changed.mjs', machines: null },
    { level: 'user', event: 'UserPromptSubmit', matcher: null, command: 'node ~/.claude/hooks/context-note.mjs', machines: null },
    { level: 'user', event: 'PreToolUse', matcher: 'Bash', command: 'node ~/.claude/hooks/guard.mjs', machines: only(machines[machines.length - 1]!) },
    { level: 'project', event: 'Stop', matcher: null, command: 'node scripts/notify.mjs', machines: null },
  ]
  const files = quiet ? [] : [
    { path: 'src/cart/Cart.tsx', lines: 1_420, reads: 61, tokens: 412_000 },
    { path: 'src/api/client.ts', lines: 980, reads: 38, tokens: 141_000 },
    { path: 'src/cart/legacy.ts', lines: 2_310, reads: 6, tokens: 127_000 },
    { path: 'scripts/seed.ts', lines: 1_050, reads: 0, tokens: 0 },
  ].filter((file) => file.lines > norms.fileLines)
  const rows = tally
    ? files.filter((file) => file.reads > 0)
    : files.map((file) => ({ ...file, reads: null, tokens: null })).sort((a, b) => b.lines - a.lines)
  const startTokens = quiet ? 21_000 : 52_300
  const part = (kind: StartPart['kind'], items: [string, number][]): StartPart => ({ kind, tokens: items.reduce((sum, [, tokens]) => sum + tokens, 0), items: items.map(([name, tokens]) => ({ name, tokens, ...(kind === 'instructions' && { opens: true as const }) })) })
  const parts = [
    part('mcp', [['docs-search', 6_200], ['tasks', 6_200], ['browser', 5_800], ['logbook', 2_400]]),
    part('tools', [['Bash', 3_900], ['Edit', 1_400], ['Read', 1_200], ['Grep', 900]]),
    part('instructions', [['D:\\projects\\shop\\CLAUDE.md', 4_700], ['C:\\Users\\john\\.claude\\projects\\D--projects-shop\\memory\\MEMORY.md', 3_500], ['C:\\Users\\john\\.claude\\CLAUDE.md', 1_200]]),
    { kind: 'system', tokens: 6_100, items: [] },
    part('skills', [['video-planner', 1_100], ['tasks:task', 900], ['coding', 600], ['release', 400]]),
  ] as StartPart[]
  const known = parts.reduce((sum, each) => sum + each.tokens, 0)
  const biggest = instructions[0]!.bytes
  return {
    state: 'ok',
    data: {
      at: new Date().toISOString(),
      norms,
      machines,
      missing: [],
      instructions: { over: biggest > norms.instructionBytes, bytes: biggest, rows: instructions },
      hooks,
      start: {
        machine: machines[0]!,
        sessionId: 'f1a2b3c4-0009',
        at: new Date(Date.now() - 40 * 60_000).toISOString(),
        tokens: startTokens,
        parts: quiet ? [{ kind: 'other', tokens: startTokens, items: [] }] : [...parts.sort((a, b) => b.tokens - a.tokens), { kind: 'other', tokens: Math.max(0, startTokens - known), items: [] }],
      },
      bigFiles: { over: rows.length > 0, count: rows.length, rows, tally },
      servers: { 'docs-search': { pkg: 'docs-search', tracker: false }, browser: { pkg: 'playwright', tracker: false }, tasks: { pkg: 'tasks', tracker: true } },
    },
  }
}

/** `leaks/norms`: the project's own norms, `null` — back to the shared one. */
export function fakeLeaksCommand(state: EvenKeelState, name: string, body: Record<string, unknown>): EvenKeelState | null {
  if (name !== 'leaks/norms') return fakeChoiceCommand(state, name, body)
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
