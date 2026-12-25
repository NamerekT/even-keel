import type { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_QUIET, type QuietHours } from '../notify/model.js'
import { memoryDatabase } from '../storage/memory.js'
import type { ReportMachine } from './build.js'
import { DEFAULT_REPORTS, type Report, type ReportCost, type ReportKind, type ReportSettings } from './model.js'
import { Reporter, SETTLE_MS, type Alive, type Look, type ReporterDeps } from './reporter.js'
import { ReportStore } from './store.js'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const at = (time: string) => Date.parse(`${time}Z`)
const LINES = { added: 10, removed: 2, testAdded: 4, testRemoved: 0 }

let db: PGlite
let store: ReportStore
let now: number
let alive: Alive | undefined
let look: Look
let quiet: QuietHours
let machines: ReportMachine[]
let cost: ReportCost | null | 'silent'
let projects: Record<string, { settings: ReportSettings; notify: boolean }>
let told: { kind: ReportKind; reports: Report[] }[]
let changed: string[][]
let deps: ReporterDeps
let reporter: Reporter

const on = (patch: Partial<ReportSettings> = {}): ReportSettings => ({ ...DEFAULT_REPORTS, on: true, zone: 'UTC', week: { on: true, day: 1, at: '08:00' }, ...patch })

/** The hub starts: a new reporter over the same database. */
const start = () => {
  reporter = new Reporter(deps)
}

/** The hub runs for a while, a look every `step`. */
const run = async (ms: number, step = MINUTE) => {
  for (const end = now + ms; now < end; ) {
    now += Math.min(step, end - now)
    await reporter.tick()
  }
}
const until = (time: string) => run(at(time) - now)
/** The hub starts and settles. */
const startAt = async (time: string) => {
  now = at(time)
  start()
  await reporter.tick()
  await run(SETTLE_MS)
}
const close = (task: string, time: string, patch: Partial<Parameters<ReportStore['close']>[0]> = {}) =>
  store.close({ project: 'abc', task, title: `Title of ${task}`, closedAt: at(time), machine: null, lines: LINES, pending: false, ...patch })
const kept = async (project = 'abc') => (await store.page({ project })).rows.map(({ kind, to }) => `${kind} ${to.slice(0, 13)}`)

beforeEach(async () => {
  db = await memoryDatabase()
  store = new ReportStore(db)
  alive = undefined
  look = { working: [], away: new Set(), waiting: [], readings: [] }
  quiet = { ...DEFAULT_QUIET }
  machines = []
  cost = null
  projects = { abc: { settings: on(), notify: true } }
  told = []
  changed = []
  deps = {
    store,
    now: () => new Date(now),
    projects: () => projects,
    look: () => look,
    waits: () => [{ task: 'ABC-9', title: 'Waits', why: 'asks', text: 'Which one?', chat: true }],
    quiet: () => quiet,
    alive: () => Promise.resolve(structuredClone(alive)),
    saveAlive: (value) => {
      alive = structuredClone(value)
      return Promise.resolve()
    },
    accounts: () => ({ 'claude:john.doe@example.com': { name: 'john.doe', agent: 'claude', plan: 'Pro' } }),
    machines: () => machines,
    red: () => ({ fixes: [], seen: [] }),
    cost: () => Promise.resolve(cost),
    tell: (kind, reports) => told.push({ kind, reports }),
    changed: (list) => changed.push(list),
    log: () => {},
  }
})

afterEach(() => db.close())

describe('Reporter', { timeout: 60_000 }, () => {
  it('makes the report at its hour and tells of it once', async () => {
    await startAt('2026-12-22T07:30')
    await close('ABC-1', '2026-12-22T07:40')
    await until('2026-12-22T08:05')
    expect(told.map(({ kind, reports }) => [kind, reports.map(({ project, from, to }) => [project, from, to])])).toEqual([
      ['day', [['abc', '2026-12-21T08:00:00.000Z', '2026-12-22T08:00:00.000Z']]],
    ])
    expect(told[0]!.reports[0]!.data).toMatchObject({ done: [{ task: 'ABC-1', title: 'Title of ABC-1', lines: LINES }], waits: [{ task: 'ABC-9' }], missing: [] })
    expect(changed).toEqual([['abc']])
    start()
    await reporter.tick()
    await run(10 * MINUTE)
    expect(told).toHaveLength(1)
  })

  it('says of a day without a task that nothing was finished, while the hub ran', async () => {
    await startAt('2026-12-22T09:00')
    await run(DAY, 4 * MINUTE)
    expect(told.map(({ reports }) => reports[0]!.data.done)).toEqual([[]])
  })

  it('tells of one day and one week after two months off, and never again', async () => {
    await startAt('2026-10-19T07:00')
    await close('ABC-1', '2026-10-19T07:30')
    await until('2026-10-19T08:01')
    expect(told.map(({ kind }) => kind)).toEqual(['day', 'week'])
    // The last evening the hub ran: its day and its week were never told of.
    await run(12 * HOUR, 4 * MINUTE)
    await close('ABC-2', '2026-10-19T19:00')
    told = []

    await startAt('2026-12-20T12:00')
    await run(HOUR)
    expect(told.map(({ kind, reports }) => [kind, reports.map(({ to }) => to.slice(0, 10))])).toEqual([
      ['day', ['2026-10-20']],
      ['week', ['2026-10-26']],
    ])
    expect(told[0]!.reports[0]!.data).toMatchObject({ done: [{ task: 'ABC-2' }], waits: null })
    // The days nobody worked, the hub off, leave no reports.
    expect(await kept()).toEqual(['week 2026-10-26T08', 'day 2026-10-20T08', 'week 2026-10-19T08', 'day 2026-10-19T08'])

    start()
    await reporter.tick()
    await run(HOUR)
    expect(told).toHaveLength(2)
  })

  it('does not send a notification again when the hub stopped right after it', async () => {
    await startAt('2026-12-22T07:50')
    deps.tell = (kind, reports) => {
      told.push({ kind, reports })
      throw new Error('the hub stopped')
    }
    await expect(until('2026-12-22T08:00')).rejects.toThrow('the hub stopped')
    deps.tell = (kind, reports) => told.push({ kind, reports })
    await startAt('2026-12-22T08:02')
    await run(10 * MINUTE)
    expect(told).toHaveLength(1)
  })

  it('makes one notification of several projects, without one whose notifications are off', async () => {
    projects = { abc: { settings: on(), notify: true }, ops: { settings: on(), notify: true }, quiet: { settings: on(), notify: false }, off: { settings: on({ on: false }), notify: true } }
    await startAt('2026-12-22T07:50')
    await until('2026-12-22T08:01')
    expect(told.map(({ reports }) => reports.map(({ project }) => project).sort())).toEqual([['abc', 'ops']])
    expect(await kept('quiet')).toHaveLength(1)
    expect(await kept('off')).toEqual([])
  })

  it('waits for the end of the quiet hours', async () => {
    quiet = { on: true, from: '23:00', to: '09:30', zone: 'UTC', urgent: true }
    await startAt('2026-12-22T07:50')
    await until('2026-12-22T09:29')
    expect(told).toEqual([])
    expect(await kept()).toHaveLength(1)
    await until('2026-12-22T09:31')
    expect(told).toHaveLength(1)
  })

  it('starts from the moment the reports were turned on, each time', async () => {
    projects.abc!.settings = on({ on: false })
    await startAt('2026-12-20T07:00')
    await run(2 * DAY, 4 * MINUTE)
    projects.abc!.settings = on()
    await run(4 * MINUTE)
    expect(await kept()).toEqual([])
    await until('2026-12-22T08:01')
    expect(await kept()).toEqual(['day 2026-12-22T08'])
  })

  it('counts the work of sessions side by side once, and of each task on its own', async () => {
    const work = (task: string) => ({ project: 'abc', task, machine: '' })
    await startAt('2026-12-22T06:00')
    look.working = [work('ABC-1'), work('ABC-2')]
    await run(30 * MINUTE)
    look.working = [work('ABC-2')]
    await run(30 * MINUTE)
    // A restart while the session works on.
    await startAt(new Date(now + 3 * MINUTE).toISOString().slice(0, 16))
    look.working = []
    await run(MINUTE)
    await close('ABC-1', '2026-12-22T07:30')
    await close('ABC-2', '2026-12-22T07:31')
    await until('2026-12-22T08:01')
    const { data } = told[0]!.reports[0]!
    expect(data.workedMs).toBe(65 * MINUTE)
    expect(data.done.map(({ workedMs }) => workedMs)).toEqual([30 * MINUTE, 65 * MINUTE])
  })

  it('sums the waits for a limit: the project’s own in the tile, every project’s by account', async () => {
    projects.ops = { settings: on({ on: false }), notify: true }
    const wait = (project: string) => ({ project, machine: '', account: 'claude:john.doe@example.com' })
    await startAt('2026-12-22T05:00')
    look.readings = [{ account: 'claude:john.doe@example.com', window: 'sevenDay', used: 85, size: null, unit: '%', resetsAt: at('2026-12-26T00:00') }]
    look.waiting = [wait('abc')]
    await run(20 * MINUTE)
    look.waiting = [wait('ops')]
    look.readings = [{ ...look.readings[0]!, used: 97 }]
    await run(30 * MINUTE)
    look.waiting = []
    await until('2026-12-22T08:01')
    const { data } = told[0]!.reports[0]!
    expect(data.ranOut).toEqual({ times: 1, waitedMs: 19 * MINUTE })
    expect(data.accounts).toMatchObject([{ name: 'john.doe', plan: 'Pro', week: { spent: 12, now: 97 }, fiveHour: null, ranOut: 1, waitedMs: 48 * MINUTE }])
  })

  it('names a machine off the link and fills the report in without a word once it is back and has cleaned up', async () => {
    machines = [{ id: '', name: 'hub', online: true }, { id: 'pc', name: 'desk', online: false }]
    look.away = new Set(['pc'])
    await startAt('2026-12-22T07:00')
    await close('ABC-1', '2026-12-22T07:30', { machine: 'pc', lines: null, pending: true })
    await until('2026-12-22T08:01')
    expect(told[0]!.reports[0]!.data).toMatchObject({ done: [{ task: 'ABC-1', lines: null }], missing: [{ kind: 'machine', id: 'pc', name: 'desk' }] })
    const { id } = told[0]!.reports[0]!

    machines[1]!.online = true
    look.away = new Set()
    await run(5 * MINUTE)
    expect((await store.get(id))!.data.missing).toHaveLength(1)
    // The cleanup after the task runs hours late: its time stays the moment it was closed at.
    await close('ABC-1', '2026-12-22T08:06', { machine: 'pc' })
    await run(2 * MINUTE)
    expect((await store.get(id))!.data).toMatchObject({ done: [{ task: 'ABC-1', closedAt: '2026-12-22T07:30:00.000Z', lines: LINES }], waits: [{ task: 'ABC-9' }], missing: [] })
    expect(told).toHaveLength(1)
    expect(changed).toHaveLength(2)
  })

  it('takes a session found at work on a machine back on the link for working all along', async () => {
    machines = [{ id: 'pc', name: 'desk', online: true }]
    await startAt('2026-12-22T05:00')
    look.working = [{ project: 'abc', task: 'ABC-1', machine: 'pc' }]
    await run(10 * MINUTE)
    look = { ...look, working: [], away: new Set(['pc']) }
    await run(HOUR)
    look = { ...look, working: [{ project: 'abc', task: 'ABC-1', machine: 'pc' }], away: new Set() }
    await run(MINUTE)
    look.working = []
    await until('2026-12-22T08:01')
    expect(told[0]!.reports[0]!.data.workedMs).toBe(71 * MINUTE)
  })

  it('asks the stats that did not answer again', async () => {
    cost = 'silent'
    await startAt('2026-12-22T07:50')
    await until('2026-12-22T08:01')
    const { id, data } = told[0]!.reports[0]!
    expect(data).toMatchObject({ cost: null, missing: [{ kind: 'stats' }] })
    cost = { usd: 38.2, tokens: 11_400_000 }
    await run(11 * MINUTE)
    expect((await store.get(id))!.data).toMatchObject({ cost, missing: [] })
    expect(told).toHaveLength(1)
  })

  it('keeps one report of a stretch when the hour is moved within the day', async () => {
    await startAt('2026-12-22T07:50')
    await until('2026-12-22T08:01')
    projects.abc!.settings = on({ day: { on: true, at: '08:30', from: '08:00', to: '08:00' } })
    await until('2026-12-22T08:31')
    expect(await kept()).toEqual(['day 2026-12-22T08'])
    expect(told).toHaveLength(1)
  })
})
