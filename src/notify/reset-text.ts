import type { Language } from '../language.js'
import { DAY_MS, type ResetGift } from '../limits/resets.js'
import type { ResetAccount } from '../notice/en-notify.js'
import type { NotifyEvent } from './classify.js'

const RU = new Intl.PluralRules('ru')
const ruForm = (count: number, one: string, few: string, many: string) => ({ one, few }[RU.select(count) as 'one' | 'few'] ?? many)

const WORDS = {
  en: {
    title: (count: number, days: number | null) => `${count === 1 ? 'A limit reset burns' : `${count} limit resets burn`} ${days === null ? 'within a day' : days === 1 ? 'in a day' : `in ${days} days`}`,
    used: ({ span, model, percent }: ResetGift) => `${span === 'sevenDay' ? 'week' : span === 'model' ? `${model ?? 'Fable'} week` : 'five hours'} ${percent}% used`,
    before: (count: number, at: string) => `Use ${count === 1 ? 'it' : 'them'} before ${at}.`,
  },
  ru: {
    title: (count: number, days: number | null) =>
      `${count === 1 ? 'Сброс лимита сгорит' : `${count} ${ruForm(count, 'сброс', 'сброса', 'сбросов')} лимита ${ruForm(count, 'сгорит', 'сгорят', 'сгорят')}`} ${days === null ? 'в течение суток' : days === 1 ? 'через день' : `через ${days} ${ruForm(days, 'день', 'дня', 'дней')}`}`,
    used: ({ span, model, percent }: ResetGift) => `${span === 'sevenDay' ? 'недели' : span === 'model' ? `недели ${model ?? 'Fable'}` : 'пяти часов'} потрачено ${percent}%`,
    before: (count: number, at: string) => `Используй ${count === 1 ? 'его' : 'их'} до ${at}.`,
  },
} satisfies Record<Language, unknown>

/** The end as a person reads it, in the zone kept with the quiet hours; none kept — in UTC, which it says. */
function endText(at: string, language: Language, zone: string | null): string {
  const text = new Intl.DateTimeFormat(language, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: zone ?? 'UTC' }).format(new Date(at))
  return zone === null ? `${text} UTC` : text
}

/** The message of limit resets that end soon (BTN-981): how many and when, what is used of each account, until when to press. */
export function resetText(event: NotifyEvent, language: Language, zone: string | null): { title: string; body: string } {
  const { at, last, accounts } = event.notice.params as { at: string; last: boolean; accounts: ResetAccount[] }
  const words = WORDS[language]
  const days = last ? null : Math.max(1, Math.round((Date.parse(at) - Date.parse(event.at)) / DAY_MS))
  const lines = accounts.map(({ name, used }) => (used === null ? `${name}.` : `${name}: ${words.used(used)}.`))
  return { title: words.title(accounts.length, days), body: [...new Set(lines), words.before(accounts.length, endText(at, language, zone))].join('\n') }
}
