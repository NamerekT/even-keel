/** The bounds of a cron expression's five fields: minute, hour, day of the month, month, day of the week (0 and 7 — Sunday). */
const BOUNDS = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 7]] as const
const PART = /^(?:\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/
const DAYS_AHEAD = 366

/**
 * The first moment (ms) after `after` a 5-field cron expression matches, in the local zone; `null` — it cannot be read
 * or matches nothing within a year. With both days restricted either one is enough, as in vixie-cron.
 */
export function cronNext(cron: string, after: number): number | null {
  const fields = cron.trim().split(/\s+/)
  const sets = fields.length === BOUNDS.length ? BOUNDS.map(([min, max], index) => valuesOf(fields[index]!, min, max)) : []
  const [minutes, hours, days, months, weekdays] = sets
  if (minutes == null || hours == null || days == null || months == null || weekdays == null) return null
  const either = !fields[2]!.startsWith('*') && !fields[4]!.startsWith('*')
  const from = new Date(after)
  for (let ahead = 0; ahead <= DAYS_AHEAD; ahead++) {
    const date = new Date(from.getFullYear(), from.getMonth(), from.getDate() + ahead)
    if (!months.has(date.getMonth() + 1)) continue
    const fits = [days.has(date.getDate()), weekdays.has(date.getDay()) || (date.getDay() === 0 && weekdays.has(7))]
    if (!(either ? fits.some(Boolean) : fits.every(Boolean))) continue
    for (const hour of hours) {
      for (const minute of minutes) {
        const at = new Date(date.getFullYear(), date.getMonth(), date.getDate(), hour, minute).getTime()
        if (at > after) return at
      }
    }
  }
  return null
}

/** The values of a field in order; `null` — not a field. */
function valuesOf(field: string, min: number, max: number): Set<number> | null {
  const values = new Set<number>()
  for (const part of field.split(',')) {
    const [match, first, last, step] = PART.exec(part) ?? []
    if (match === undefined) return null
    const low = first === undefined ? min : Number(first)
    const high = last !== undefined ? Number(last) : first === undefined || step !== undefined ? max : low
    const by = step === undefined ? 1 : Number(step)
    if (low < min || high > max || low > high || by < 1) return null
    for (let value = low; value <= high; value += by) values.add(value)
  }
  return new Set([...values].sort((a, b) => a - b))
}
