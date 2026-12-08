import { LEAK_SECTIONS, type LeakId, type LeakNormKey, type StatsLeaks } from '../../../src/stats/leaks.js'
import { formatTokens } from '../format.js'
import { t } from '../i18n/index.js'
import { formatDuration, formatShare, formatUsd } from '../stats/format.js'

/** A piece of a finding's line: text, a command or a path in mono, a mark in the accent with its tip. */
export type Part = string | { code: string } | { accent: string; tip: string }

export interface FindingRow {
  id: LeakId
  over: boolean
  /** Nothing to judge by in the period: no sessions, no reads. */
  noData: boolean
  value: string
  caption: string
  line: Part[]
  /** A secondary fact of the figure, shown on pointing. */
  tip?: string
}

/** The norm each finding is judged by: "Change the norm" opens the Norms on its line. */
export const NORM_OF: Record<LeakId, LeakNormKey> = {
  start: 'startTokens',
  reread: 'rereadShare',
  ramp: 'rampTokens',
  loops: 'loopRepeats',
  overEstimate: 'overEstimate',
  bigModel: 'smallTaskMinutes',
}

export function normText(key: LeakNormKey, value: number): string {
  if (key === 'startTokens' || key === 'rampTokens') return formatTokens(value)
  if (key === 'rereadShare') return t.units.percent(String(value))
  if (key === 'overEstimate') return `×${value}`
  if (key === 'smallTaskMinutes') return formatDuration(value * 60)
  return String(value)
}

/** A call as the transcript briefs it, `Bash <command>`: the command alone reads better. */
export const callText = (brief: string): string => brief.replace(/^Bash /, '')

export const minutes = (value: number): string => formatDuration(value * 60)

function findingOf(id: LeakId, leaks: StatsLeaks): FindingRow {
  const norm = (key: LeakNormKey) => normText(key, leaks.norms[key])
  switch (id) {
    case 'start': {
      const { over, sessions, median } = leaks.start
      return { id, over, noData: median === null, value: median === null ? '—' : formatTokens(median), caption: t.leaks.start.caption(norm('startTokens')), line: [t.leaks.start.line(sessions)] }
    }
    case 'reread': {
      const { over, reads, repeats, share, files } = leaks.reread
      const worst = files[0]
      return {
        id, over, noData: share === null, value: formatShare(share), caption: t.leaks.reread.caption(repeats, reads),
        line: worst === undefined ? [t.leaks.reread.line] : [{ code: worst.path }, ` ${t.leaks.reread.worst(worst.repeats)}`],
      }
    }
    case 'ramp': {
      const { over, sessions, count, rows } = leaks.ramp
      const worst = rows[0]
      return {
        id, over, noData: sessions === 0, value: String(count), caption: t.leaks.ramp.caption(count, norm('rampTokens')),
        line: [worst === undefined ? t.leaks.ramp.about : t.leaks.ramp.line(worst.task ?? t.leaks.ramp.noTask, formatTokens(worst.tokens))],
      }
    }
    case 'loops': {
      const { over, count, rows } = leaks.loops
      const worst = rows[0]
      return {
        id, over, noData: false, value: String(count), caption: `${t.leaks.loops.count(count)} ${t.leaks.loops.caption(leaks.norms.loopRepeats)}`,
        line: worst === undefined ? [t.leaks.loops.about] : [{ code: callText(worst.brief) }, ` ${t.leaks.loops.line(worst.times)}`],
      }
    }
    case 'overEstimate': {
      const { over, closed, count, rows } = leaks.overEstimate
      const worst = rows[0]
      const line: Part[] = worst === undefined ? [t.leaks.overEstimate.about] : [t.leaks.overEstimate.line(worst.task, minutes(worst.estimateMin), minutes(worst.activeMin))]
      if (worst?.splitOffered) line.push(' ', { accent: t.leaks.overEstimate.split, tip: t.leaks.overEstimate.splitTip })
      return { id, over, noData: closed === 0, value: String(count), caption: t.leaks.overEstimate.caption(closed), line }
    }
    case 'bigModel': {
      const { over, count, cost, limit } = leaks.bigModel
      return {
        id, over, noData: false, value: formatUsd(cost), caption: t.leaks.bigModel.caption,
        line: [count === 0 ? t.leaks.bigModel.about : t.leaks.bigModel.line(count, norm('smallTaskMinutes'))],
        ...(limit === null ? {} : { tip: t.leaks.bigModel.limitTip(formatShare(limit)) }),
      }
    }
  }
}

/** Every finding in the page's order, its section's and its own. */
export function findingRows(leaks: StatsLeaks): FindingRow[] {
  return LEAK_SECTIONS.flatMap((section) => section.leaks.map((id) => findingOf(id, leaks)))
}

/** The project the page and the header's count look at: the one last picked, while it is there and shown; else the first shown. */
export function pickProject(projects: readonly string[], tests: ReadonlySet<string>, includeTests: boolean, stored: string | null): string | null {
  const shown = projects.filter((id) => includeTests || !tests.has(id))
  return stored !== null && shown.includes(stored) ? stored : (shown[0] ?? null)
}
