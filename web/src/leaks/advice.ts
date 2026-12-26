import type { LeakId, LeaksInventory, StatsLeaks } from '../../../src/stats/leaks.js'
import { formatTokens } from '../format.js'
import { t } from '../i18n/index.js'
import type { Sub } from '../i18n/leaks-window-ru.js'
import { formatShare, formatUsd } from '../stats/format.js'
import { minutes, normText, NORM_OF, type FindingRow } from './findings.js'

export interface Advice {
  /** The line under the window's title: the figure against its norm. */
  sub: Sub
  why: string
  do: readonly string[]
}

/** Tasks a line of advice names one by one. */
const NAMED = 5

const named = (tasks: readonly string[]): string =>
  tasks.length <= NAMED ? tasks.join(', ') : `${tasks.slice(0, NAMED).join(', ')} ${t.leaks.window.prompt.more(tasks.length - NAMED)}`

/** More work than estimated and more waiting for commands are two causes, each with its own advice. */
function overEstimateAdvice(leaks: StatsLeaks): Advice {
  const { count, closed, rows, waited } = leaks.overEstimate
  const { norm, why, whyWaited, doOffered, doWaited, do: doWork } = t.leaks.overEstimate
  const { subs } = t.leaks.window
  const offered = rows.filter((each) => each.splitOffered).map((each) => each.task)
  const waits = [...rows, ...waited.rows].some((each) => each.commands.length > 0) && (waited.count > 0 || rows.some((each) => each.waitMin > each.workMin))
  return {
    sub: count > 0 ? subs.overEstimate(count, closed, norm(leaks.norms.overEstimate)) : subs.waited(waited.count, closed),
    why: [...(count > 0 ? [why(count, closed, norm(leaks.norms.overEstimate))] : []), ...(waited.count > 0 ? [whyWaited(waited.count, closed, minutes(waited.minutes))] : [])].join(' '),
    do: [...(count > 0 ? doWork : []), ...(offered.length > 0 ? [doOffered(named(offered))] : []), ...(waits ? doWaited : [])],
  }
}

/** The figure of a finding against its norm, why it costs and what to do; `period` — the page's, as it names it. */
export function adviceOf(id: LeakId, leaks: StatsLeaks | null, inventory: LeaksInventory | null, row: FindingRow, period: string): Advice {
  const norms = leaks?.norms ?? inventory!.norms
  const norm = normText(NORM_OF[id], norms[NORM_OF[id]])
  const { subs } = t.leaks.window
  switch (id) {
    case 'instructions':
      return { sub: subs.instructions(row.value, norm), why: t.leaks.instructions.why(row.value, norm), do: t.leaks.instructions.do }
    case 'bigFiles': {
      const { count, tally } = inventory!.bigFiles
      return {
        sub: tally ? subs.bigFilesRead(count, norm) : subs.bigFiles(count, norm),
        why: tally ? t.leaks.bigFiles.whyRead(count, norm) : t.leaks.bigFiles.why(count, norm),
        do: t.leaks.bigFiles.do,
      }
    }
    case 'start': {
      if (leaks === null) return { sub: subs.newest(row.value, norm), why: t.leaks.start.whyNewest(row.value, norm), do: t.leaks.start.do }
      const { median, sessions } = leaks.start
      const extra = formatTokens(Math.max(0, (median ?? 0) - norms.startTokens))
      return { sub: subs.start(row.value, norm, sessions), why: t.leaks.start.why(row.value, extra, sessions), do: t.leaks.start.do }
    }
    case 'hooks': {
      if (leaks === null) return { sub: subs.configured(row.value), why: t.leaks.hooks.whyConfigured, do: t.leaks.hooks.do }
      const { tokens, rows } = leaks.hooks
      return { sub: subs.hooks(row.value, norm), why: t.leaks.hooks.why(formatTokens(tokens ?? 0), rows[0]?.firings ?? 0, norm), do: t.leaks.hooks.do }
    }
    default:
      return tallyAdvice(id, leaks!, row, norm, period)
  }
}

/** The findings only Tally tells. */
function tallyAdvice(id: LeakId, leaks: StatsLeaks, row: FindingRow, norm: string, period: string): Advice {
  const { subs } = t.leaks.window
  switch (id) {
    case 'reread': {
      const { repeats, reads, share } = leaks.reread
      return { sub: subs.reread(formatShare(share), norm), why: t.leaks.reread.why(repeats, reads, formatShare(share)), do: t.leaks.reread.do }
    }
    case 'ramp': {
      const { count, sessions, median } = leaks.ramp
      return { sub: subs.ramp(count, sessions, norm), why: t.leaks.ramp.why(count, sessions, norm, median === null ? '—' : formatTokens(median)), do: t.leaks.ramp.do }
    }
    case 'loops': {
      const { count, rows } = leaks.loops
      return { sub: subs.loops(row.value, row.caption), why: t.leaks.loops.why(count, Math.max(0, ...rows.map((each) => each.times))), do: t.leaks.loops.do }
    }
    case 'heavy': {
      const { count, calls, tokens } = leaks.heavy
      return { sub: subs.heavy(count, calls, norm), why: t.leaks.heavy.why(count, calls, formatTokens(tokens), norm), do: t.leaks.heavy.do }
    }
    case 'bigModel': {
      const { cost, limit } = leaks.bigModel
      const why = t.leaks.bigModel.why(norm, formatUsd(cost))
      return { sub: subs.bigModel(formatUsd(cost), norm), why: limit === null ? why : `${why} ${t.leaks.bigModel.whyLimit(formatShare(limit))}`, do: t.leaks.bigModel.do }
    }
    case 'unused':
      return { sub: subs.unused(leaks.unused.count, norm, period), why: t.leaks.unused.why, do: t.leaks.unused.do }
    case 'overEstimate':
      return overEstimateAdvice(leaks)
    default:
      throw new Error(`no advice for ${id}`)
  }
}
