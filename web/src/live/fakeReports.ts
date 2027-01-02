import { fail } from '../../../src/notice/notice.js'
import { coversDate, isTaskKey } from '../../../src/reports/find.js'
import { DEFAULT_REPORTS, REPORT_ROWS, reportId, type Report, type ReportAccount, type ReportCost, type ReportData, type ReportKind, type ReportList, type ReportPage, type ReportRow, type ReportSettings, type ReportSpend } from '../../../src/reports/model.js'
import type { EvenKeelState } from '../../../src/state.js'
import { fakeChatId } from './fakeChats.js'

/**
 * `?reportsState=<state>`: the reports are on and there are some (BTN-2430). `on` — two weeks of them; `one` — a single one of
 * one task; `many` — a year of them with ten times the tasks; `long` — long titles; `empty` — none has come yet; `idle` —
 * the last day has no finished task; `partial` — a machine and the stats did not answer; `late` — made long after its
 * day; `slow` — read for five seconds; `fail` — the reads fail; `old` — they are off, with three from before. Without
 * the parameter they are off and there are none.
 */
export type FakeReports = 'on' | 'one' | 'many' | 'long' | 'empty' | 'idle' | 'partial' | 'late' | 'slow' | 'fail' | 'old'

const DAY_MS = 24 * 60 * 60_000
const HOUR_MS = 60 * 60_000
const PAGE_ROWS = 40
const SLOW_MS = 5_000

const TITLES = ['Order lines by their links', 'Refund button on the receipt', 'Search finds words with typos', 'Empty cart says what to do', 'Faster product list', 'Login keeps the page you came from', 'Export orders to CSV', 'Dark theme for the invoice']
const LONG = 'The import of the old catalogue keeps the order of the pictures, the prices in every currency and the notes the shop left on each product'

const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone

export function withFakeReports(state: EvenKeelState): EvenKeelState {
  const reports: ReportSettings = { ...DEFAULT_REPORTS, on: true, zone: zone(), week: { on: true, day: 1, at: '08:00' }, blocks: { ...DEFAULT_REPORTS.blocks, red: true, cost: true } }
  return withSettings(state, Object.fromEntries(state.projects.map((project) => [project, reports])))
}

function withSettings(state: EvenKeelState, reports: Record<string, ReportSettings>): EvenKeelState {
  const projects = Object.fromEntries(Object.entries(state.config.projects).map(([id, form]) => [id, reports[id] === undefined ? form : { ...form, reports: reports[id] }]))
  return { ...state, config: { ...state.config, projects } }
}

/** `reports/settings` writes the project's settings as the service would. */
export function fakeReportsCommand(state: EvenKeelState, name: string, body: Record<string, unknown>): EvenKeelState | null {
  return name === 'reports/settings' ? withSettings(state, { [String(body.project)]: body.settings as ReportSettings }) : null
}

/** The answer to a read of the reports; `undefined` — it is no such read. */
export async function fakeReportsQuery(state: EvenKeelState, name: string, body: Record<string, unknown>, mode: string | null): Promise<ReportList | ReportPage | Report | undefined> {
  if (!name.startsWith('reports/')) return undefined
  if (mode === 'slow') await new Promise((resolve) => setTimeout(resolve, SLOW_MS))
  if (mode === 'fail') throw fail('reports.gone', {})
  const project = String(body.project)
  const prefix = state.taskPrefixes[project] ?? state.projectKeys[project] ?? 'ABC'
  const all = periodsOf(mode).map((period) => reportOf(project, prefix, period, mode))
  if (name === 'reports/list') return { rows: all.slice(0, REPORT_ROWS).map(rowOf), total: all.length }
  if (name === 'reports/get') {
    const found = all.find(({ id }) => id === body.report)
    if (found === undefined) throw fail('reports.gone', {})
    return found
  }
  const find = String(body.find ?? '').trim()
  const matching = all.filter((report) => (body.kind == null || report.kind === body.kind) && (isTaskKey(find) ? report.data.done.some(({ task }) => task === find.toUpperCase()) : coversDate(report, find)))
  const start = body.after == null ? 0 : matching.findIndex(({ id }) => id === body.after) + 1
  const rows = matching.slice(start, start + PAGE_ROWS)
  return { rows: rows.map(rowOf), next: start + rows.length < matching.length ? rows.at(-1)!.id : null }
}

interface Period {
  kind: ReportKind
  /** Days before the last report. */
  back: number
}

/** The last day's first; each Monday brings the week before it too. */
function periodsOf(mode: string | null): Period[] {
  const days = mode === null || mode === 'empty' ? 0 : mode === 'one' ? 1 : mode === 'old' ? 3 : mode === 'many' ? 365 : 14
  return Array.from({ length: days }, (_, back) => back).flatMap((back) => {
    const day: Period = { kind: 'day', back }
    return new Date(lastEnd() - back * DAY_MS).getDay() === 1 && days > 3 ? [{ kind: 'week', back } satisfies Period, day] : [day]
  })
}

/** This morning at eight, or yesterday's. */
function lastEnd(): number {
  const at = new Date().setHours(8, 0, 0, 0)
  return at > Date.now() ? at - DAY_MS : at
}

const rowOf = ({ id, kind, from, to, zone: of, data }: Report): ReportRow => ({ id, kind, from, to, zone: of, done: data.done.length, waits: data.waits?.length ?? null, workedMs: data.workedMs, ranOut: data.ranOut.times })

function reportOf(project: string, prefix: string, { kind, back }: Period, mode: string | null): Report {
  const to = lastEnd() - back * DAY_MS
  const from = to - (kind === 'week' ? 7 : 1) * DAY_MS
  return { id: reportId(project, `${kind}-${back}`), project, kind, from: new Date(from).toISOString(), to: new Date(to).toISOString(), zone: zone(), madeAt: new Date(to).toISOString(), data: dataOf(project, prefix, kind, back, to, mode) }
}

function dataOf(project: string, prefix: string, kind: ReportKind, back: number, to: number, mode: string | null): ReportData {
  const week = kind === 'week'
  const idle = mode === 'idle' && back === 0
  const partial = mode === 'partial' && back === 0
  const count = idle ? 0 : mode === 'one' ? 1 : [14, 25, 6, 18, 3][back % 5]! * (week ? 6 : 1) * (mode === 'many' ? 10 : 1)
  const title = (index: number) => (mode === 'long' && index % 2 === 0 ? LONG : TITLES[index % TITLES.length]!)
  const done = Array.from({ length: count }, (_, index) => ({
    task: `${prefix}-${41 + back * 25 + index}`,
    title: title(index),
    closedAt: new Date(to - ((index + 1) * HOUR_MS) / 2).toISOString(),
    workedMs: [12, 38, 54, 21, 96][index % 5]! * 60_000,
    lines: partial && index % 3 === 0 ? null : { added: [212, 1840, 64, 930][index % 4]!, removed: [14, 220, 8, 77][index % 4]!, testAdded: [70, 610, 0, 402][index % 4]!, testRemoved: 0 },
  }))
  // ABC-5 is the fake chain's task: with `?chain=ask` it waits in its chat now.
  const waits: ReportData['waits'] = [
    { task: `${prefix}-5`, title: title(2), why: 'asks', text: 'Keep the old prices in the archive or recount them by the rate of the day?', chat: true },
    { task: `${prefix}-12`, title: title(1), why: 'question', text: null, chat: false },
    { task: `${prefix}-13`, title: title(3), why: 'skipped', text: null, chat: false },
  ]
  return {
    done,
    waits: mode === 'late' && back === 0 ? null : mode === 'many' ? Array.from({ length: 20 }, (_, index) => ({ ...waits[index % 3]!, task: `${prefix}-${200 + index}` })) : waits.slice(0, mode === 'one' ? 1 : [2, 0, 0, 1, 3][back % 5]),
    workedMs: (week ? 71 : [9, 16, 4][back % 3]!) * HOUR_MS + 12 * 60_000,
    ranOut: mode === 'one' ? { times: 0, waitedMs: 0 } : { times: week ? 6 : [2, 0, 1][back % 3]!, waitedMs: week ? 5 * HOUR_MS : [68, 0, 25][back % 3]! * 60_000 },
    accounts: mode === 'one' ? accountsOf(1).slice(0, 1) : mode === 'many' ? [0, 1, 2].flatMap((copy) => accountsOf(1).map((account) => ({ ...account, id: `${account.id}-${copy}` }))) : accountsOf(week ? 5 : 1),
    red: idle || mode === 'one' ? [] : [
      { at: new Date(to - 5 * HOUR_MS).toISOString(), commit: '3f9c2ab', end: 'fixed', endedAt: new Date(to - 5 * HOUR_MS + 18 * 60_000).toISOString() },
      { at: new Date(to - HOUR_MS).toISOString(), commit: 'b71e004', end: 'open', endedAt: null },
    ],
    cost: partial ? null : costOf(project, prefix, week, mode, idle, title),
    missing: partial ? [{ kind: 'machine', id: 'laptop', name: 'laptop' }, { kind: 'stats' }] : [],
  }
}

/** Chats, tasks (one not done, one with no limit) and the rest; `many` — more tasks than a page holds. */
function costOf(project: string, prefix: string, week: boolean, mode: string | null, idle: boolean, title: (index: number) => string): ReportCost {
  if (idle) return { usd: 0, tokens: 0, rows: [] }
  const times = week ? 5.6 : 1
  const row = (what: ReportSpend['what'], id: string, name: string | null, usd: number, limit5h: number | null, sessions: number): ReportSpend => ({
    what,
    id,
    title: name,
    project: what === 'chat' ? project : null,
    open: false,
    usd: usd * times,
    // By kind of token: cache writes, cache reads, output, and an input too small to be drawn.
    kinds: [usd * 0.47 * times, usd * 0.35 * times, usd * 0.176 * times, usd * 0.004 * times],
    limit: limit5h === null ? null : (limit5h * times) / 8,
    limit5h: limit5h === null ? null : limit5h * times,
    sessions,
    all: null,
  })
  const chats = ['Plan the cache warm-up for long tasks', 'Read the flaky e2e logs of the Windows runner', 'Sketch the export format']
  const tasks = mode === 'one' ? 1 : mode === 'many' ? 40 : 5
  const rows = [
    // The ids of the fake chats of these names (the first of them is the one that asks), so a press opens its own.
    ...(mode === 'one' ? [] : chats.map((name, index) => row('chat', fakeChatId(project, index + 2), mode === 'long' && index === 0 ? LONG : name, [9.8, 5.2, 3.1][index]!, [38, 13, 10][index]!, 2))),
    ...Array.from({ length: tasks }, (_, index) => ({
      ...row('task', `${prefix}-${41 + index}`, title(index), 8.4 / (index + 1.2), index === 3 ? null : 40 / (index + 2), 1 + (index % 3)),
      open: index === 0,
      all: index === 0 ? 14.2 * times : null,
    })),
    row('other', '', null, 0.42, 1, 7),
  ]
  return { usd: rows.reduce((total, each) => total + each.usd, 0), tokens: week ? 71_300_000 : 11_400_000, rows }
}

/** Every kind of account a report has: a week with a model's own, a month of requests, a month of money. */
function accountsOf(times: number): ReportAccount[] {
  const none = { fiveHour: null, week: null, models: [], month: null, ranOut: 0, waitedMs: 0 }
  return [
    { ...none, id: 'claude:john', name: 'john.doe', agent: 'claude', plan: 'pro', fiveHour: { spent: 280 * times, now: 41 }, week: { spent: 12 * times, now: 97 }, models: [{ model: 'Fable', spent: 5 * times, now: 38 }], ranOut: 2, waitedMs: 68 * 60_000 },
    { ...none, id: 'claude:jane', name: 'jane.roe', agent: 'claude', plan: 'max', fiveHour: { spent: 40 * times, now: 12 }, week: { spent: 4 * times, now: 23 }, models: [{ model: 'Fable', spent: 7 * times, now: 41 }] },
    { ...none, id: 'codex:sam', name: 'sam', agent: 'codex', plan: 'plus', fiveHour: { spent: 110 * times, now: 60 }, week: { spent: 18 * times, now: 61 } },
    { ...none, id: 'copilot:sam', name: 'sam', agent: 'copilot', plan: null, month: { spent: 42 * times, limit: 300, currency: null } },
    { ...none, id: 'opencode:key', name: 'key-main', agent: 'opencode', plan: null, month: { spent: 4.1 * times, limit: null, currency: 'USD' } },
  ]
}
