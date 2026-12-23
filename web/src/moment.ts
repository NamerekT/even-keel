import type { Language } from '../../src/language.js'

/** Building a format costs far more than using it, and a page of dates asks for them on every render (EKR-255). */
const formats = new Map<string, Intl.DateTimeFormat>()

function formatOf(language: Language, dated: boolean): Intl.DateTimeFormat {
  const key = `${language}:${dated}`
  const kept = formats.get(key)
  if (kept !== undefined) return kept
  const made = new Intl.DateTimeFormat(language, {
    ...(dated && { day: 'numeric', month: 'short' }),
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  })
  formats.set(key, made)
  return made
}

/** A local reset time; retain legacy notices whose value was already formatted. */
export function localMoment(at: string, now: Date, language: Language): string {
  const moment = new Date(at)
  if (Number.isNaN(moment.getTime())) return at
  return formatOf(language, moment.toDateString() !== now.toDateString()).format(moment)
}
