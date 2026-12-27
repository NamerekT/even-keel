// The server's messages of notifications to outside channels (BTN-123, `docs/notify.md`), spread into `en`.
import type { ResetGift, ResetKind } from '../limits/resets.js'
import { reportLabel } from '../reports/label.js'
import type { ReportKind } from '../reports/model.js'

const day = (at: string) => at.slice(0, 10)

/** An account whose limit reset ends (BTN-981); `used` — the window it is mostly for, `null` — a kind Even Keel does not know. */
export interface ResetAccount {
  key: string
  name: string
  kind: ResetKind
  used: ResetGift | null
}

const RESET_KINDS: Record<ResetKind, string> = { full: 'full', week: 'week', fable: 'Fable', fiveHour: '5-hour', other: 'other' }

/** Reports of one kind that came at once (BTN-2430), one a project: `project` — the first one's, `done` and `waits` — of them all. */
export interface ReportTold {
  project: string
  kind: ReportKind
  reports: string[]
  from: string
  to: string
  zone: string
  done: number
  /** `null` — not known. */
  waits: number | null
}

/** What an action from a notification did: an answer by its option, a switch to an account. */
export type NotifyActionWhat = 'answer' | 'switch'

/** A one-way channel's kind as `notify.hookFailed` names it. */
const HOOK_NAMES: Record<string, string> = { ntfy: 'ntfy', discord: 'Discord', slack: 'Slack', webhook: 'the webhook' }

export const NOTIFY_NOTICES = {
  // Entries of the event log the notifications need that no other entry tells.
  'eventLog.chainEnded': (_: { project: string }) => 'the chain ran out of tasks',
  'eventLog.chainAtStop': (_: { project: string }) => 'the chain came to its stop',
  // `on`, `machine` — a machine elsewhere's folder: its id and name (BTN-2602).
  'eventLog.signInEnds': (p: { key: string; at: string; agent?: string; folder?: string; on?: string; machine?: string }) =>
    `the sign-in${p.machine === undefined ? '' : ` on "${p.machine}"`} ends on ${day(p.at)}: sign in again before then`,
  // `last` — within a day; `at` — the end to the minute.
  'eventLog.resetEnds': (p: { at: string; last: boolean; accounts: ResetAccount[] }) =>
    `${p.accounts.length === 1 ? 'a limit reset ends' : 'limit resets end'} on ${day(p.at)}: ${p.accounts.map((each) => `${each.name} (${RESET_KINDS[each.kind]})`).join(', ')}`,
  'eventLog.resetUsed': (p: { key: string; kind: ResetKind }) => `a limit reset is used (${RESET_KINDS[p.kind] ?? p.kind})`,
  'eventLog.resetExpired': (p: { key: string; kind: ResetKind }) => `a limit reset expired, not used (${RESET_KINDS[p.kind] ?? p.kind})`,
  'eventLog.report': (p: ReportTold) =>
    `${p.reports.length === 1 ? `the report for ${reportLabel(p, 'en')} is ready` : `the reports of ${p.reports.length} projects for ${reportLabel(p, 'en')} are ready`}: ${p.done} done${p.waits === null || p.waits === 0 ? '' : `, ${p.waits} ${p.waits === 1 ? 'waits' : 'wait'} for you`}`,
  'eventLog.update': (p: { version: string }) => `Even Keel ${p.version} is out`,
  // `via` — the channel's name; `closed` — the question was answered elsewhere or the account cannot be switched to now.
  'eventLog.notifyAction': (p: { what: NotifyActionWhat; via: string; choice: string; task?: string; key?: string; closed?: true }) =>
    p.what === 'answer'
      ? p.closed ? `“${p.choice}” from ${p.via} came after the question was closed` : `answered “${p.choice}” from ${p.via}`
      : p.closed ? `the switch to ${p.choice} from ${p.via} was not done: that account cannot be switched to now` : `switched to ${p.choice} from ${p.via}`,
  'notify.unknownChannel': (p: { id: string }) => 'no notification channel ' + p.id + ': reload the page',
  'notify.unknownKind': (p: { kind: string }) => `this version of Even Keel cannot send to a channel of the kind ${p.kind}: update Even Keel or remove the channel`,
  'notify.sendFailed': (p: { channel: string }) => `the message to ${p.channel} was not delivered`,
  'notify.actionUnknown': () => 'this notification\'s action is no longer known: open Even Keel\'s page',
  'notify.actionClosed': () => 'the question is already closed',
  'notify.zone': (p: { zone: string }) => `${p.zone} is not a time zone this server knows`,
  'notify.pushNoDevices': () => 'no browser gets these notifications: open the page on a device and turn them on there',
  // `reason` — the push service's HTTP status or the network error, the same for every browser that failed.
  'notify.pushFailed': (p: { reason: string }) => `the push service did not take the notification (${p.reason})`,
  // The Telegram channel (BTN-2034); `reason` — the Bot API's description or the network error, never the token.
  'notify.telegramToken': () => 'Telegram does not know this bot token: copy it from @BotFather again',
  'notify.telegramTaken': () => 'a Telegram channel with this bot is already there',
  'notify.telegramNoChat': () => 'no chat pressed "Start" in the bot yet: open the link and press it',
  'notify.telegramNotLinked': () => 'the Telegram channel has no bot or chat: remove it and connect it again',
  'notify.telegramFailed': (p: { reason: string }) => `Telegram did not take the message (${p.reason})`,
  // ntfy, Discord, Slack and the webhook (BTN-2035); `reason` — the HTTP status with the channel's words or the
  // network error, never the address.
  'notify.ntfyServer': () => 'the ntfy server must be an http:// or https:// address, such as https://ntfy.sh',
  'notify.ntfyTopic': () => 'a topic is 1 to 64 Latin letters, digits, "-" or "_"',
  'notify.discordAddress': () => 'this is not a Discord webhook address: copy it in the Discord channel\'s settings → Integrations → Webhooks',
  'notify.slackAddress': () => 'this is not a Slack Incoming Webhook address: it starts with https://hooks.slack.com/',
  'notify.hookAddress': () => 'the webhook needs an http:// or https:// address',
  'notify.hookIsKind': (p: { kind: string }) => `this is a ${p.kind} address: add it as a ${p.kind} channel`,
  'notify.hookNotSet': () => 'the channel has no address kept: remove it and add it again',
  'notify.hookFailed': (p: { kind: string; reason: string }) => `${HOOK_NAMES[p.kind] ?? p.kind} did not take the message (${p.reason})`,
  // The reports of a project's day and week (BTN-2430, `docs/reports.md`).
  'config.reports': (p: { field: string }) => `config: projects[].reports.${p.field} is not valid: fix it in the report settings of the project or remove the key`,
  'reports.gone': () => 'there is no such report in this project: open the list of its reports',
}
