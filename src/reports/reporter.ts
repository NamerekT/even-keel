import type { QuietHours } from '../notify/model.js'
import { isQuiet } from '../notify/quiet.js'
import { buildReport, fillReport, type BuildSources } from './build.js'
import { isNews, unionMs, type LimitReading } from './limits.js'
import { REPORT_KINDS, type Report, type ReportKind, type ReportSettings, type ReportWait } from './model.js'
import { arrivals } from './schedule.js'
import type { LimitWait, Stretch } from './store.js'

export const REPORT_TICK_MS = 60_000
/** A pause between two looks past this is the hub off, or its computer asleep. */
const OFF_MS = 5 * 60_000
/** A session still at work after a restart this short worked on through it. */
const SHORT_OFF_MS = 15 * 60_000
/** After a start the machines come back to the link and the sessions are read: no report is made before. */
export const SETTLE_MS = 2 * 60_000
const DAY_MS = 24 * 60 * 60_000
/** How long the samples of limits are kept, and how far back a report is still filled in. */
const KEPT_MS = 45 * DAY_MS
/** A report made this long after its moment does not say who waits: they wait now, not then. */
const FRESH_MS = 12 * 60 * 60_000
/** How often the stats that did not answer are asked again. */
const REFILL_MS = 10 * 60_000

/** When the hub last looked, and when it was off lately (`reports.alive`). */
export interface Alive {
  at: number
  off: Stretch[]
}

/** The state of this moment, as the reports see it. */
export interface Look {
  /** The tasks whose session works now, on the machines on the link; `machine` `''` — the hub's own. */
  working: { project: string; task: string; machine: string }[]
  /** The machines off the link: nothing is known of their sessions. */
  away: ReadonlySet<string>
  /** The chains that stand on an account's limit. */
  waiting: Omit<LimitWait, 'from' | 'to'>[]
  readings: LimitReading[]
}

export interface ReporterDeps extends BuildSources {
  now(): Date
  projects(): Record<string, { settings: ReportSettings; notify: boolean }>
  look(): Look
  waits(project: string): ReportWait[]
  quiet(): QuietHours
  alive(): Promise<Alive | undefined>
  saveAlive(alive: Alive): Promise<void>
  /** One notification about the reports of a kind, one a project. */
  tell(kind: ReportKind, reports: Report[]): void
  /** The reports of these projects changed: the page reads them again. */
  changed(projects: string[]): void
  log(line: string): void
}

interface Open {
  stretch: Stretch
  machine: string
}

/**
 * Keeps the records the reports are made of and makes each report at its hour (`docs/reports.md`). However long the hub
 * was off, a person is told of at most the newest report of each kind: the rest are kept without a word.
 */
export class Reporter {
  private readonly started: number
  private alive: Alive | undefined
  private last: number | null = null
  /** The stretches of work and of waiting under way, by project and task, or by project and machine. */
  private readonly work = new Map<string, Open & { project: string; task: string }>()
  private readonly waiting = new Map<string, LimitWait>()
  private readings: Map<string, LimitReading> | undefined
  private running: Promise<void> | undefined
  private refilled = 0
  private pruned = 0

  constructor(private readonly deps: ReporterDeps) {
    this.started = deps.now().getTime()
  }

  /** One look: records, the reports due, the numbers that came late, the notification. A look under way is joined. */
  tick(): Promise<void> {
    this.running ??= this.look().finally(() => {
      this.running = undefined
    })
    return this.running
  }

  private async look(): Promise<void> {
    const now = this.deps.now().getTime()
    const before = await this.awake(now)
    await this.record(now, before)
    if (now - this.started < SETTLE_MS) return
    const changed = new Set<string>()
    await this.make(now, changed)
    await this.fill(now, changed)
    await this.tell(now)
    if (changed.size > 0) this.deps.changed([...changed])
    if (now - this.pruned >= DAY_MS) {
      this.pruned = now
      await this.deps.store.prune(now - KEPT_MS)
    }
  }

  /** Marks the hub alive and notes a stretch it was off; returns when it last looked. */
  private async awake(now: number): Promise<number | null> {
    const known = this.alive ?? (await this.deps.alive())
    const before = known?.at ?? null
    const off = (known?.off ?? []).filter(([, to]) => now - to < 2 * 7 * DAY_MS)
    if (before !== null && now - before > OFF_MS) off.push([before, now])
    this.alive = { at: now, off }
    await this.deps.saveAlive(this.alive)
    return before
  }

  private async record(now: number, before: number | null): Promise<void> {
    const { store } = this.deps
    const look = this.deps.look()
    const first = this.last === null
    // Between two looks a session is taken for working since the last one, unless the hub slept in between.
    const since = this.last !== null && now - this.last <= OFF_MS ? this.last : now
    if (first && before !== null && now - before <= SHORT_OFF_MS) await this.resume(before)
    this.last = now

    const working = new Set<string>()
    for (const { project, task, machine } of look.working) {
      const key = `${project}/${task}`
      working.add(key)
      const open = this.work.get(key)
      const stretch: Stretch = [open?.stretch[0] ?? since, now]
      this.work.set(key, { project, task, machine, stretch })
      if (stretch[1] > stretch[0]) await store.work(project, task, stretch)
    }
    // A session on a machine off the link goes on unseen: found at work once it is back, it worked all along.
    for (const [key, open] of this.work) if (!working.has(key) && !look.away.has(open.machine) && now - this.started >= SETTLE_MS) this.work.delete(key)

    const standing = new Set<string>()
    for (const wait of look.waiting) {
      const key = `${wait.project}/${wait.machine}/${wait.account}`
      standing.add(key)
      const open = { ...wait, from: this.waiting.get(key)?.from ?? now, to: now }
      this.waiting.set(key, open)
      if (open.to > open.from) await store.wait(open)
    }
    for (const key of this.waiting.keys()) if (!standing.has(key)) this.waiting.delete(key)

    this.readings ??= new Map((await store.lastSamples()).map((sample) => [`${sample.account}\n${sample.window}`, sample]))
    for (const reading of look.readings) {
      const key = `${reading.account}\n${reading.window}`
      if (!isNews(this.readings.get(key), reading)) continue
      this.readings.set(key, reading)
      await store.sample({ ...reading, at: now })
    }
  }

  /** The stretches a short restart cut in two go on, if their sessions are still at work. */
  private async resume(before: number): Promise<void> {
    for (const [project] of Object.entries(this.deps.projects())) {
      for (const { task, stretch } of await this.deps.store.openWork(project, before - 2 * REPORT_TICK_MS)) {
        this.work.set(`${project}/${task}`, { project, task, machine: '', stretch })
      }
    }
  }

  private async make(now: number, changed: Set<string>): Promise<void> {
    const { store } = this.deps
    for (const [project, { settings }] of Object.entries(this.deps.projects())) {
      for (const kind of REPORT_KINDS) {
        const mark = await store.mark(project, kind)
        if (!settings.on || !settings[kind].on || settings.zone === null) {
          if (mark !== null) await store.dropMark(project, kind)
          continue
        }
        if (mark === null) {
          await store.setMark(project, kind, now)
          continue
        }
        const due = arrivals(settings, kind, mark, now)
        for (const [n, arrival] of due.entries()) {
          if (!(await this.idle(project, arrival.from, arrival.to))) {
            const fresh = n === due.length - 1 && now - arrival.at < FRESH_MS
            const data = await buildReport(this.deps, { project, from: arrival.from, to: arrival.to }, fresh ? this.deps.waits(project) : null)
            await store.add(project, kind, arrival, settings.zone, now, data)
            changed.add(project)
          }
          await store.setMark(project, kind, arrival.at)
        }
      }
    }
  }

  /** Nothing was done over the period and the hub was off for most of it: no report says so. */
  private async idle(project: string, from: number, to: number): Promise<boolean> {
    if (unionMs(this.alive?.off ?? [], from, to).ms * 2 < to - from) return false
    const [closed, worked] = await Promise.all([this.deps.store.closed(project, from, to), this.deps.store.worked(project, from, to)])
    return closed.length === 0 && worked.length === 0
  }

  private async fill(now: number, changed: Set<string>): Promise<void> {
    const askStats = now - this.refilled >= REFILL_MS
    if (askStats) this.refilled = now
    for (const report of await this.deps.store.incomplete(now - KEPT_MS)) {
      if (Date.parse(report.madeAt) === now) continue
      const machine = report.data.missing.some(({ kind }) => kind === 'machine')
      if (!machine && !askStats) continue
      const sources: BuildSources = askStats ? this.deps : { ...this.sources(), cost: () => Promise.resolve('silent') }
      const data = await fillReport(sources, { project: report.project, from: Date.parse(report.from), to: Date.parse(report.to) }, report.data)
      if (data === null) continue
      await this.deps.store.fill(report.id, data)
      changed.add(report.project)
    }
  }

  private sources(): BuildSources {
    const { deps } = this
    return { store: deps.store, accounts: () => deps.accounts(), machines: (project) => deps.machines(project), red: (project) => deps.red(project), cost: (...asked) => deps.cost(...asked) }
  }

  /**
   * Tells of the newest untold report of each kind and project, all of a kind at once; the older ones are marked told
   * with them. The marks go first: a hub that stops right after the notification does not send it again.
   */
  private async tell(now: number): Promise<void> {
    if (isQuiet(this.deps.quiet(), new Date(now))) return
    const untold = await this.deps.store.untold()
    if (untold.length === 0) return
    await this.deps.store.tell(untold.map(({ id }) => id), now)
    const projects = this.deps.projects()
    for (const kind of REPORT_KINDS) {
      const newest = new Map<string, Report>()
      for (const report of untold) if (report.kind === kind && !newest.has(report.project) && projects[report.project]?.notify === true) newest.set(report.project, report)
      if (newest.size > 0) this.deps.tell(kind, [...newest.values()])
    }
    this.deps.log(`reports: told of the newest of ${untold.length} new`)
  }
}
