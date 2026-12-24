import { language, t } from '../i18n/index.js'
import { waitHasFix, type ChainWait } from '../waits.js'
import { clock, daysBetween } from './stopTime.js'

/** A moment in as few letters as it stays clear: the clock within a day, the weekday with it within a week, then the date alone. */
function briefWhen(moment: Date, now: Date): string {
  if (moment.getTime() - now.getTime() < 86_400_000) return clock(moment)
  if (daysBetween(now, moment) < 7) return `${new Intl.DateTimeFormat(language, { weekday: 'short' }).format(moment)} ${clock(moment)}`
  return new Intl.DateTimeFormat(language, { day: 'numeric', month: 'short' }).format(moment).replace(/\.$/, '')
}

/** "until 20:34" said ever shorter, down to the bare time: a narrow phone has room for some eight letters, the tip says the rest. */
export function untilForms(until: string, now: Date): string[] {
  const when = briefWhen(new Date(until), now)
  return [t.chain.stops.until(when), t.chain.stops.untilTight(when), when]
}

/**
 * What the strip under the chain's buttons says of a wait (BTN-2251), the longest form first: its time where one is
 * known and still ahead, what is wrong where the person can end the wait (BTN-2252).
 */
export function waitForms(wait: ChainWait, now: Date): string[] {
  if (waitHasFix(wait)) return [t.chainStatus.held[wait.kind], t.chainStatus.waiting]
  const until = wait.kind === 'limits' ? wait.wait.next : wait.kind === 'limit' || wait.kind === 'model' ? wait.until : null
  if (until === null || Date.parse(until) <= now.getTime()) return [t.chainStatus.waiting]
  // The poll only looks at the limits again: neither "until" nor a bare time, which would promise that the chain goes on.
  if (wait.kind === 'limits') {
    const when = briefWhen(new Date(until), now)
    return [t.chainStatus.limitsCheck(when), t.chainStatus.check(when), t.chainStatus.checkTight(when)]
  }
  const forms = untilForms(until, now)
  return [`${wait.kind === 'model' ? wait.model : t.chainStatus.waitFor.limit} ${forms[0]}`, ...forms]
}
