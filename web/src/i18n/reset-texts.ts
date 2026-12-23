import type { ResetGift, ResetKind } from '../../../src/limits/resets.js'
import { localized } from './index.js'
import { plural } from './plural.js'

type Day = 'today' | 'tomorrow'

const en = {
  title: 'Limit resets',
  kinds: { full: 'Full reset', week: 'Week reset', fable: 'Fable reset', fiveHour: '5-hour reset', other: 'Limit reset' } satisfies Record<ResetKind, string>,
  /** The kind inside a sentence. */
  inline: { full: 'a full reset', week: 'a week reset', fable: 'a Fable reset', fiveHour: 'a 5-hour reset', other: 'a limit reset' } satisfies Record<ResetKind, string>,
  days: { today: 'today', tomorrow: 'tomorrow' } satisfies Record<Day, string>,
  dayAt: (day: string, time: string) => `${day} at ${time}`,
  count: (count: number) => (count === 1 ? '1 reset' : `${count} resets`),
  ends: (what: string, at: string) => `${what} ends ${at}`,
  firstEnds: (what: string, at: string) => `${what}, first ends ${at}`,
  until: (at: string) => `until ${at}`,
  noDate: 'no date given',
  left: (span: string) => `${span} left`,
  givesBack: 'Gives back now',
  gift: ({ span, model }: ResetGift) => (span === 'sevenDay' ? 'Week' : span === 'model' ? `${model ?? 'Fable'} week` : '5 hours'),
  nothing: 'nothing to give back',
  nothingOnFable: 'nothing used on Fable',
  more: (count: number, last: string | null) => `${count} more${last === null ? '' : `, the last until ${last}`}`,
  signIn: (email: string) => `Sign in there as ${email}`,
  open: (site: string) => `Open ${site}`,
  menu: (count: number) => `Limit resets: ${count}`,
  burns: (account: string, what: string, day: Day) => `${account}: ${what} burns ${day}`,
  waits: (at: string | null) => (at === null ? 'The chain waits for the limit.' : `The chain waits until ${at}.`),
  use: (account: string, what: string) => `${account} has ${what}: use it, and the chain goes on by itself.`,
}

const ru: typeof en = {
  title: 'Сбросы лимита',
  kinds: { full: 'Полный сброс', week: 'Сброс недели', fable: 'Сброс Fable', fiveHour: 'Сброс пяти часов', other: 'Сброс лимита' },
  inline: { full: 'полный сброс', week: 'сброс недели', fable: 'сброс Fable', fiveHour: 'сброс пяти часов', other: 'сброс лимита' },
  days: { today: 'сегодня', tomorrow: 'завтра' },
  dayAt: (day, time) => `${time} ${day}`,
  count: (count) => `${count} ${plural('ru', count, { one: 'сброс', few: 'сброса', many: 'сбросов', other: 'сброса' })}`,
  ends: (what, at) => `${what} до ${at}`,
  firstEnds: (what, at) => `${what}, первый до ${at}`,
  until: (at) => `до ${at}`,
  noDate: 'срок не указан',
  left: (span) => `осталось ${span}`,
  givesBack: 'Сейчас вернёт',
  gift: ({ span, model }) => (span === 'sevenDay' ? 'Неделя' : span === 'model' ? `Неделя ${model ?? 'Fable'}` : '5 часов'),
  nothing: 'возвращать нечего',
  nothingOnFable: 'на Fable ничего не потрачено',
  more: (count, last) => `Ещё ${count}${last === null ? '' : `, последний до ${last}`}`,
  signIn: (email) => `Войдите там как ${email}`,
  open: (site) => `Открыть ${site}`,
  menu: (count) => `Сбросы лимита: ${count}`,
  burns: (account, what, day) => `${account}: ${what} сгорит ${day === 'today' ? 'сегодня' : 'завтра'}`,
  waits: (at) => (at === null ? 'Цепочка ждёт лимита.' : `Цепочка ждёт до ${at}.`),
  use: (account, what) => `У ${account} есть ${what}: используйте его, и цепочка пойдёт дальше сама.`,
}

/** The limit resets on the page (BTN-981): the account row's line and list, the header's last day, the chain's banner. */
export const resetTexts = localized((language) => (language === 'ru' ? ru : en))
