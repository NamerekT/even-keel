/** Times one part of a build; the same name twice adds up. */
export type Part = <T>(name: string, build: () => T) => T

export interface SlowBuildOptions {
  /** A build longer than this is logged. */
  thresholdMs?: number
  /** At most one line per this interval; the builds between are counted into the next line. */
  everyMs?: number
  /** The clock builds are timed with. */
  now?: () => number
  /** The clock the interval is kept with. */
  wall?: () => number
}

/**
 * Times a build part by part and, when one is slow, logs one line naming its slowest parts and the untimed rest
 * (BTN-2068): the live hub tells what its state build costs, which no test with fake data does.
 */
export function slowBuilds(
  what: string,
  log: (line: string) => void,
  { thresholdMs = 100, everyMs = 10 * 60_000, now = () => performance.now(), wall = Date.now }: SlowBuildOptions = {},
): <T>(build: (part: Part) => T) => T {
  let loggedAt: number | null = null
  let held = 0
  let heldSlowest = 0
  return (build) => {
    const parts = new Map<string, number>()
    const part: Part = (name, run) => {
      const start = now()
      try {
        return run()
      } finally {
        parts.set(name, (parts.get(name) ?? 0) + now() - start)
      }
    }
    const start = now()
    const result = build(part)
    const total = now() - start
    if (total < thresholdMs) return result
    const at = wall()
    if (loggedAt !== null && at - loggedAt < everyMs) {
      held++
      heldSlowest = Math.max(heldSlowest, total)
      return result
    }
    const timed = [...parts.values()].reduce((sum, ms) => sum + ms, 0)
    const named = [...parts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name, ms]) => `${name} ${Math.round(ms)} ms`)
    const rest = total - timed
    const since = held === 0 ? '' : ` (${held} more slow build${held === 1 ? '' : 's'} since the last line, the slowest ${Math.round(heldSlowest)} ms)`
    log(`${what}: a build took ${Math.round(total)} ms: ${[...named, ...(rest >= 1 ? [`the rest ${Math.round(rest)} ms`] : [])].join(', ')}${since}`)
    loggedAt = at
    held = 0
    heldSlowest = 0
    return result
  }
}
