import type { FixEpisode } from '../chain/launches.js'
import { spentOver, unionMs, type LimitSample, type Spent } from './limits.js'
import type { ReportAccount, ReportCost, ReportData, ReportGap, ReportRed, ReportWait, WindowSpent } from './model.js'
import type { ReportStore } from './store.js'

/** A wait a restart of the hub cut in two is one wait. */
const ONE_WAIT_MS = 15 * 60_000

/** An account as it is known now, by `accountIdOf`. */
export interface KnownAccount {
  name: string
  agent: string
  plan: string | null
}

export interface ReportMachine {
  /** `''` — the hub's own. */
  id: string
  name: string
  online: boolean
}

/** What a report takes from outside its own tables. */
export interface BuildSources {
  store: ReportStore
  accounts(): Readonly<Record<string, KnownAccount>>
  /** The machines the project's tasks run on. */
  machines(project: string): ReportMachine[]
  /** The fixes of the project's main and the commits the event log called red. */
  red(project: string): { fixes: readonly FixEpisode[]; seen: readonly { at: string; commit: string }[] }
  /** `null` — the stats are off; `'silent'` — they did not answer. */
  cost(project: string, from: number, to: number): Promise<ReportCost | null | 'silent'>
}

interface Period {
  project: string
  from: number
  to: number
}

/** The report of a period; `waits` — who waits for a person now, `null` when the period is long over. */
export async function buildReport(sources: BuildSources, period: Period, waits: ReportWait[] | null): Promise<ReportData> {
  const { project, from, to } = period
  const [measured, cost] = await Promise.all([measure(sources, period), sources.cost(project, from, to)])
  const away = sources.machines(project).filter((machine) => !machine.online || measured.pending.has(machine.id))
  return {
    ...measured.data,
    waits,
    red: redOf(sources.red(project), from, to),
    cost: cost === 'silent' ? null : cost,
    missing: [...away.map(({ id, name }): ReportGap => ({ kind: 'machine', id, name })), ...(cost === 'silent' ? [{ kind: 'stats' } as const] : [])],
  }
}

/**
 * A report with the numbers it lacked, once a machine is back and has cleaned up after its tasks, or the stats answer;
 * `null` — nothing new. What was known when it was made, such as who waited, stays.
 */
export async function fillReport(sources: BuildSources, period: Period, data: ReportData): Promise<ReportData | null> {
  const { project, from, to } = period
  const machines = sources.machines(project)
  const lacksStats = data.missing.some(({ kind }) => kind === 'stats')
  const cost = lacksStats ? await sources.cost(project, from, to) : 'silent'
  const back = data.missing.some((gap) => gap.kind === 'machine' && machines.some(({ id, online }) => online && id === gap.id))
  if (!back && cost === 'silent') return null
  const measured = await measure(sources, period)
  const missing = data.missing.filter((gap) => (gap.kind === 'stats' ? cost === 'silent' : measured.pending.has(gap.id) || machines.find(({ id }) => id === gap.id)?.online !== true))
  if (missing.length === data.missing.length) return null
  return { ...data, ...measured.data, cost: cost === 'silent' ? data.cost : cost, missing }
}

type Measured = Pick<ReportData, 'done' | 'workedMs' | 'ranOut' | 'accounts'>

/** What the hub's own records say of the period, and the machines that still owe the lines of a task. */
async function measure({ store, accounts }: BuildSources, { project, from, to }: Period): Promise<{ data: Measured; pending: Set<string> }> {
  const [closed, worked, samples, waits] = await Promise.all([store.closed(project, from, to), store.worked(project, from, to), store.samples(from, to), store.waits(from, to)])
  const work = await store.workOf(project, closed.map(({ task }) => task))
  const own = unionMs(waits.filter((wait) => wait.project === project).map((wait) => [wait.from, wait.to]), from, to, ONE_WAIT_MS)
  return {
    data: {
      done: closed.map(({ task, title, closedAt, lines }) => ({ task, title, closedAt: new Date(closedAt).toISOString(), workedMs: work[task] ?? null, lines })),
      workedMs: unionMs(worked, from, to).ms,
      ranOut: { times: own.times, waitedMs: own.ms },
      accounts: accountsOf(accounts(), samples, waits, from, to),
    },
    pending: new Set(closed.flatMap(({ pending, machine }) => (pending ? [machine ?? ''] : []))),
  }
}

const percent = (spent: Spent | null | undefined): WindowSpent | null => (spent == null ? null : { spent: spent.spent, now: spent.now })

/** The accounts that spent something or were waited for, the most used first; one gone since is named by its e-mail. */
function accountsOf(known: Readonly<Record<string, KnownAccount>>, samples: LimitSample[], waits: { account: string; from: number; to: number }[], from: number, to: number): ReportAccount[] {
  const windows = new Map<string, Map<string, Spent>>()
  for (const [key, list] of Map.groupBy(samples, ({ account, window }) => `${account}\n${window}`)) {
    const spent = spentOver(list, from, to)
    const [account, window] = key.split('\n') as [string, string]
    if (spent === null) continue
    if (!windows.has(account)) windows.set(account, new Map())
    windows.get(account)!.set(window, spent)
  }
  const ids = new Set([...windows.keys(), ...waits.map(({ account }) => account)])
  const found = [...ids].flatMap((id): ReportAccount[] => {
    const at = id.indexOf(':')
    const account = known[id] ?? (id.includes('@') ? { name: id.slice(at + 1), agent: id.slice(0, at), plan: null } : undefined)
    if (account === undefined) return []
    const own = windows.get(id) ?? new Map<string, Spent>()
    const waited = unionMs(waits.filter((wait) => wait.account === id).map((wait) => [wait.from, wait.to]), from, to, ONE_WAIT_MS)
    if (waited.times === 0 && [...own.values()].every(({ spent }) => spent === 0)) return []
    const month = own.get('month') ?? own.get('key') ?? own.get('balance')
    return [
      {
        id,
        ...account,
        fiveHour: percent(own.get('fiveHour')),
        week: percent(own.get('sevenDay')),
        models: [...own].flatMap(([window, spent]) => (window.startsWith('model:') ? [{ model: window.slice('model:'.length), spent: spent.spent, now: spent.now }] : [])),
        month: month === undefined ? null : month.unit === '%' ? percent(month) : { spent: month.spent, limit: month.size, currency: month.unit === '' ? null : month.unit },
        ranOut: waited.times,
        waitedMs: waited.ms,
      },
    ]
  })
  const used = (account: ReportAccount) => account.week?.spent ?? 0
  return found.sort((a, b) => b.waitedMs - a.waitedMs || used(b) - used(a) || a.name.localeCompare(b.name))
}

const sameCommit = (a: string | null, b: string) => a !== null && a !== '' && b !== '' && (a.startsWith(b) || b.startsWith(a))

function redOf({ fixes, seen }: ReturnType<BuildSources['red']>, from: number, to: number): ReportRed[] {
  const found = fixes.flatMap((fix): ReportRed[] => {
    const start = Date.parse(fix.at)
    const end = fix.end === null ? null : Date.parse(fix.end.at)
    if (start >= to || (end !== null && end < from)) return []
    const over = end !== null && end <= to
    const fixed = over && (fix.end!.how === 'landed' || fix.end!.how === 'unneeded')
    return [{ at: fix.at, commit: fix.red, end: fixed ? 'fixed' : over ? 'unknown' : 'open', endedAt: fixed ? fix.end!.at : null }]
  })
  const alone = seen.filter(({ at, commit }) => Date.parse(at) >= from && Date.parse(at) < to && !fixes.some((fix) => sameCommit(fix.red, commit)))
  return [...found, ...alone.map(({ at, commit }): ReportRed => ({ at, commit, end: 'unknown', endedAt: null }))].sort((a, b) => a.at.localeCompare(b.at))
}
