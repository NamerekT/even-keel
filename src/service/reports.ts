import { accountNameOf } from '../account/name.js'
import { closedFields } from '../chain/archive.js'
import { isFixName, isOwnName } from '../chain/fix.js'
import { fixEpisodes } from '../chain/launches.js'
import { DEMO_ACCOUNT } from '../demo/model.js'
import type { FinishOutcome } from '../git/types.js'
import type { PageReads } from '../machine/page.js'
import { notice } from '../notice/notice.js'
import type { KnownAccount } from '../reports/build.js'
import { reportsControl, type ReportsControl } from '../reports/control.js'
import { costOf, type KnownTask } from '../reports/cost.js'
import { accountIdOf, readingsOf } from '../reports/limits.js'
import { limitWaits, reportWaits, workingNow } from '../reports/look.js'
import { DEFAULT_REPORTS } from '../reports/model.js'
import { Reporter, type Alive } from '../reports/reporter.js'
import { ReportStore } from '../reports/store.js'
import type { ServiceContext } from '../service.js'
import type { AccountEntry } from '../account/model.js'
import { setStateValue, stateValue } from '../storage/service-state.js'
import { isOpen } from '../tracker/model.js'

type ReportsContext = Pick<
  ServiceContext,
  'archive' | 'choiceFor' | 'configStore' | 'db' | 'eventLog' | 'getState' | 'hub' | 'launches' | 'machineLink' | 'parentsByProject' | 'stats' | 'tasksByProject' | 'writes'
>

export interface ReportsService {
  control: ReportsControl
  tick(): Promise<void>
  /** The dispatcher's `recordClosed`. */
  closed(project: string, task: string, outcome: FinishOutcome | 'away'): void
}

/** The reports of the projects' days and weeks (BTN-2430, `docs/reports.md`): what they are made of, their tick and the page's side. */
export function wireReports(ctx: ReportsContext): ReportsService {
  const store = new ReportStore(ctx.db)
  const link = () => ctx.machineLink
  /** A machine's id as the reports keep it: `''` — the hub's own. */
  const machineId = (machine: string | undefined): string => (machine === undefined || machine === link().own() ? '' : machine)
  const pageOf = (machine: string): PageReads | undefined => (machine === '' ? link().page : link().network.remote(machine)?.page)
  /** The accounts of a machine with their limits as last read. */
  const accountsOf = (machine: string): AccountEntry[] => {
    const page = pageOf(machine)
    return (page?.panel()?.accounts ?? []).filter(({ key }) => key !== DEMO_ACCOUNT).map((entry) => ({ ...entry, limits: page!.limits(entry.key) ?? entry.limits }))
  }
  const elsewhere = (): string[] => link().network.live().filter((machine) => machineId(machine) !== '')
  const everywhere = (): AccountEntry[] => ['', ...elsewhere()].flatMap(accountsOf)
  /** The task as the trackers give it now, else as it was closed. */
  const knownTask = (project: string, task: string): KnownTask => {
    const listed = [...(ctx.tasksByProject.get(project) ?? []), ...(ctx.parentsByProject.get(project) ?? [])].find((each) => each.id === task)
    const archived = ctx.archive.find((each) => each.project === project && each.task === task)
    return {
      title: listed?.title || archived?.title || null,
      done: listed !== undefined ? !isOpen(listed.status) : archived !== undefined ? true : null,
    }
  }

  const reporter = new Reporter({
    store,
    now: () => new Date(),
    projects: () => {
      const { projects, settings } = ctx.configStore.current
      return Object.fromEntries(Object.keys(projects).map((id) => [id, { settings: settings[id]?.reports ?? DEFAULT_REPORTS, notify: settings[id]?.notify !== false }]))
    },
    look: () => {
      const state = ctx.getState()
      const away = new Set(elsewhere().filter((machine) => !link().network.connected(machine)))
      return {
        working: workingNow(state.sessions, ctx.launches, (session) => machineId(link().sessionMachine(session)), away),
        away,
        waiting: limitWaits(state, { machineOf: machineId, accounts: accountsOf, choice: (project, task) => ctx.choiceFor(project, task).account }),
        readings: everywhere().flatMap((entry) => readingsOf(entry)),
      }
    },
    waits: (project) => reportWaits(ctx.getState(), project, new Date()),
    accounts: () => {
      const known: Record<string, KnownAccount> = {}
      for (const machine of ['', ...elsewhere()]) {
        const accounts = accountsOf(machine)
        for (const entry of accounts) known[accountIdOf(entry)] ??= { name: accountNameOf(entry, accounts), agent: entry.agent, plan: entry.status?.chatgptPlan ?? entry.status?.subscriptionType ?? null }
      }
      return known
    },
    machines: (project) => {
      const { network } = link()
      const pool = network.poolOf(project)
      return (pool.length === 0 ? [link().own()] : pool).map((machine) => {
        const id = machineId(machine)
        return { id, name: network.names()[machine] ?? machine, online: id === '' || (network.connected(machine) && network.remote(machine) !== undefined) }
      })
    },
    red: (project) => ({
      fixes: (fixEpisodes(ctx.launches).episodes[project] ?? []).filter(({ id }) => isFixName(id)),
      seen: ctx.eventLog.entries.flatMap(({ at, notice: said }) => {
        if (said.code !== 'eventLog.red') return []
        const { project: of, commit } = said.params as { project: string; commit: string }
        return of === project ? [{ at, commit }] : []
      }),
    }),
    cost: async (project, from, to) => {
      const key = ctx.configStore.current.keys[project]
      if (key === undefined) return null
      const answer = await ctx.stats.spent(key, from, to)
      if (answer.state !== 'ok') return answer.state === 'off' ? null : 'silent'
      return costOf(answer.data, (task) => knownTask(project, task))
    },
    quiet: () => ctx.configStore.current.notifications.quiet,
    alive: async () => (await stateValue(ctx.db, 'reports.alive')) as Alive | undefined,
    saveAlive: (alive) => setStateValue(ctx.db, 'reports.alive', alive),
    tell: (kind, reports) => {
      const [first] = reports
      if (first === undefined) return
      const ids = reports.map(({ id }) => id)
      const known = reports.flatMap(({ data }) => (data.waits === null ? [] : [data.waits.length]))
      const done = reports.reduce((sum, { data }) => sum + data.done.length, 0)
      const waits = known.length === 0 ? null : known.reduce((sum, count) => sum + count, 0)
      const { project, from, to, zone } = first
      ctx.eventLog.add({ level: 'info', notice: notice('eventLog.report', { project, kind, reports: ids, from, to, zone, done, waits }), place: { view: 'report', project, reports: ids } })
    },
    changed: (projects) => ctx.hub.broadcast('reports', { projects }),
    log: (line) => console.log(line),
  })

  return {
    control: reportsControl({
      store,
      settings: (project) => ctx.configStore.current.settings[project]?.reports ?? DEFAULT_REPORTS,
      save: (project, settings) => ctx.configStore.saveReports(project, settings),
      notifications: () => ctx.configStore.current.notifications,
      saveNotifications: (settings) => ctx.configStore.saveNotifications(settings),
      log: (line) => console.log(line),
    }),
    tick: () => reporter.tick().catch((error: unknown) => console.warn(`reports: the look failed: ${error instanceof Error ? error.message : String(error)}`)),
    closed: (project, task, outcome) => {
      if (isOwnName(task)) return
      const away = outcome === 'away'
      const archived = ctx.archive.find((each) => each.project === project && each.task === task)
      const fields = closedFields(task, [ctx.tasksByProject.get(project) ?? [], ctx.parentsByProject.get(project) ?? []], archived)
      const machine = machineId(away ? link().assignments.machineOf(project, task) : outcome.machine)
      const record = { project, task, title: fields?.title ?? task, closedAt: Date.now(), machine: machine === '' ? null : machine, lines: away ? null : (outcome.lines ?? null), pending: away }
      ctx.writes.add(`the report's record of ${task}`, store.close(record))
    },
  }
}
