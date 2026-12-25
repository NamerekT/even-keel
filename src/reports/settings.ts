import { fail } from '../notice/notice.js'
import { isTimeZone } from '../notify/settings.js'
import { DEFAULT_REPORTS, REPORT_BLOCKS, type ReportSettings } from './model.js'

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The `reports` key of a project checked, the defaults filled in; throws `config.reports` naming the wrong field. */
export function reportSettingsOf(value: unknown): ReportSettings {
  const wrong = (field: string) => fail('config.reports', { field })
  if (value === null || value === undefined) return structuredClone(DEFAULT_REPORTS) as ReportSettings
  if (!isObject(value)) throw wrong('reports')
  const part = (name: 'day' | 'week' | 'blocks') => {
    const own = value[name] ?? {}
    if (!isObject(own)) throw wrong(name)
    return { ...DEFAULT_REPORTS[name], ...own } as Record<string, unknown>
  }
  const [day, week, blocks] = [part('day'), part('week'), part('blocks')]
  const on = value.on ?? DEFAULT_REPORTS.on
  const zone = value.zone ?? null
  if (typeof on !== 'boolean') throw wrong('on')
  if (zone !== null && (typeof zone !== 'string' || !isTimeZone(zone))) throw wrong('zone')
  if (typeof day.on !== 'boolean') throw wrong('day.on')
  if (typeof week.on !== 'boolean') throw wrong('week.on')
  for (const [field, time] of [['day.at', day.at], ['day.from', day.from], ['day.to', day.to], ['week.at', week.at]] as const) {
    if (typeof time !== 'string' || !TIME.test(time)) throw wrong(field)
  }
  if (!Number.isInteger(week.day) || (week.day as number) < 1 || (week.day as number) > 7) throw wrong('week.day')
  for (const block of REPORT_BLOCKS) if (typeof blocks[block] !== 'boolean') throw wrong(`blocks.${block}`)
  return {
    on,
    zone: zone as string | null,
    day: { on: day.on, at: day.at as string, from: day.from as string, to: day.to as string },
    week: { on: week.on, day: week.day as number, at: week.at as string },
    blocks: Object.fromEntries(REPORT_BLOCKS.map((block) => [block, blocks[block]])) as ReportSettings['blocks'],
  }
}
