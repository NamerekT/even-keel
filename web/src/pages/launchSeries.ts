import type { LaunchDay } from '../../../src/chain/launches.js'

/** How many projects of the launch chart have a colour of their own. */
const TOP = 8

export interface LaunchSeries {
  project: string
  slot: number | null
  total: number
  /** Launches by day, in the order of the days. */
  counts: number[]
}

/** The projects past the busiest ones and the removed ones, told as one. */
export interface LaunchRest {
  projects: string[]
  total: number
  counts: number[]
}

/** `slots` — the projects of the config in its order; launches of a project not there are of a removed one. */
export function launchSeries(days: readonly LaunchDay[], slots: Record<string, number | null>): { top: LaunchSeries[]; rest: LaunchRest | null } {
  const ids = [...new Set([...Object.keys(slots), ...days.flatMap((day) => Object.keys(day.counts))])]
  const ran = ids
    .map((project) => {
      const counts = days.map((day) => day.counts[project] ?? 0)
      return { project, slot: slots[project] ?? null, total: counts.reduce((sum, count) => sum + count, 0), counts }
    })
    .filter((each) => each.total > 0)
  const top = ran
    .filter((each) => Object.hasOwn(slots, each.project))
    .sort((a, b) => b.total - a.total)
    .slice(0, TOP)
  const others = ran.filter((each) => !top.includes(each))
  if (others.length === 0) return { top, rest: null }
  return {
    top,
    rest: {
      projects: others.map((each) => each.project),
      total: others.reduce((sum, each) => sum + each.total, 0),
      counts: days.map((_, index) => others.reduce((sum, each) => sum + each.counts[index]!, 0)),
    },
  }
}
