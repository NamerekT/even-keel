import { ADVICE } from '../../../src/notice/en-advice.js'
import { adviceRu } from './notices-advice-ru.js'
import { noticesEn } from './notices-en.js'
import { noticesRu } from './notices-ru.js'

/**
 * The longest a server message may be on the page (EKR-87, `docs/web/language.md`), counted with every parameter as one
 * character: the limit is on the words, a path or a task name adds nothing. Russian runs about a tenth longer.
 */
export const NOTICE_LIMITS = { en: 200, ru: 220 } as const
export type NoticeLanguage = keyof typeof NOTICE_LIMITS

/**
 * The longest the title of a paused chain's toast may be after its subject (BTN-1149), counted as the page shows it,
 * values and all: what happened, in a line. The causes and the thing to do go under it, within `NOTICE_LIMITS`
 * (`web/src/layout/eventToast.test.ts` measures both on sample entries). Any other entry's title is its code's own text.
 */
export const TOAST_TITLE_LIMITS = { en: 80, ru: 90 } as const

// Any parameter: prints as "1", counts as 1, iterates once, and any field or call of it is itself.
const stub: unknown = new Proxy(() => {}, {
  get: (_, key) =>
    key === Symbol.toPrimitive ? (hint: string) => (hint === 'number' ? 1 : '1')
    : key === Symbol.iterator ? function* () { yield stub }
    : key === 'length' ? 1
    : stub,
  apply: () => stub,
})
// The parameters a template looks a text up by, where the stub finds none.
const SAMPLES: Record<string, Record<string, unknown>> = {
  'git.failed': { step: 'clean' },
  'eventLog.packages': { problem: 'noResponse' },
  'eventLog.continued': { why: 'answer' },
  'eventLog.handoff': { why: 'credit' },
  'eventLog.limitHeld': { own: 'fix' },
  'eventLog.creditHeld': { own: 'fix' },
  'eventLog.limitStopped': { own: 'fix' },
  'eventLog.report': { kind: 'week', reports: ['a', 'b'], from: '2026-12-28T08:00:00Z', to: '2027-01-04T08:00:00Z', zone: 'UTC' },
}
const paramsOf = (code: string): unknown => new Proxy({}, { get: (_, key) => (typeof key === 'string' ? SAMPLES[code]?.[key] : undefined) ?? stub })

/** Each code's length in each language: its text with its own advice after it, as a message without a cause reads (BTN-1150). */
export function noticeLengths(): Record<NoticeLanguage, Record<string, number>> {
  const measure = (texts: Record<string, unknown>, advice: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(texts).map(([code, render]) => {
      const text = String((render as (params: unknown) => string)(paramsOf(code)))
      const tip = (advice[code] as ((params: unknown) => string | undefined) | undefined)?.(paramsOf(code))
      return [code, (tip === undefined ? text : `${text}; ${tip}`).length]
    }))
  return { en: measure(noticesEn, ADVICE), ru: measure(noticesRu, adviceRu) }
}

/** The texts longer than the limit, as `notice-lengths.json` holds them: the ones older than the rule. */
export function overLimit(lengths = noticeLengths()): Record<NoticeLanguage, Record<string, number>> {
  const over = (language: NoticeLanguage) =>
    Object.fromEntries(Object.entries(lengths[language]).filter(([, length]) => length > NOTICE_LIMITS[language]).sort(([a], [b]) => a.localeCompare(b)))
  return { en: over('en'), ru: over('ru') }
}
