import type { ProjectSpent } from '../stats/model.js'
import type { ReportCost } from './model.js'

/** What Even Keel itself knows of a task: its title and whether it is done; `null` — nothing. */
export interface KnownTask {
  title: string | null
  done: boolean | null
}

/** A report's "Cost" from what the stats read; `known` tells of a task what they may not. */
export function costOf({ usd, tokens, rows }: ProjectSpent, known: (task: string) => KnownTask): ReportCost {
  return {
    usd,
    tokens,
    rows: rows.map(({ done, ...row }) => {
      if (row.what !== 'task') return { ...row, open: false }
      const own = known(row.id)
      return { ...row, title: row.title ?? own.title, open: (own.done ?? done) === false }
    }),
  }
}
