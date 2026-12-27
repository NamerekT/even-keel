import { switchProblem, type AccountView } from '../account/model.js'
import { accountNameOf } from '../account/name.js'
import type { FixEpisode } from '../chain/launches.js'
import type { EventEntry } from '../event-log/model.js'
import { exhaustedReset } from '../limits/model.js'
import type { Notice } from '../notice/notice.js'
import type { SessionView } from '../state.js'
import { consentKey } from './holds.js'
import type { NotifyEventKind } from './model.js'

/** What a channel may offer to do right from the notification: answer by an option, switch the account. */
export type NotifyAction =
  | { kind: 'answer'; project: string; task: string; sessionId: string; ask: string; question: string; options: string[] }
  | SwitchAction

/**
 * Switch the Even Keel account to `account` after a limit; `name` — as the page names it. `from` — the active account
 * when it was offered, `spent` — an account whose limit was spent then (BTN-2073: a switch done another way or a
 * limit reset withdraws it); absent on an action issued by an older version.
 */
export interface SwitchAction {
  kind: 'switch'
  account: string
  name: string
  from?: string
  spent?: string
}

/** An entry of the event log a notification tells about. */
export interface NotifyEvent {
  kind: NotifyEventKind
  /** The same event again has the same key: one message for it (`GLUE_MS`). */
  key: string
  project: string | null
  task: string | null
  /** The project chat that asks (BTN-2056), its id and its title; `null` — not a chat's event. */
  chat: { id: string; name: string | null } | null
  /** The entry's text and its params: the commit, the cause, the version. */
  notice: Notice
  /** For an `ask`, the question asked, or how the last message of a session that stopped begins; `null` — none known. */
  question: string | null
  action: NotifyAction | null
  at: string
}

/** What of the state the entries are read against: the question asked, the fixes of main, the accounts. */
export interface ClassifyInput {
  sessions: Pick<SessionView, 'task' | 'sessionId' | 'asking' | 'ask'>[]
  fixes: Record<string, FixEpisode[]>
  account: AccountView
}

const sameCommit = (a: string, b: string) => a !== '' && b !== '' && (a.startsWith(b) || b.startsWith(a))

/** The notification of an entry; `null` — the entry is none of the events a channel gets. */
export function classify(entry: EventEntry, input: ClassifyInput): NotifyEvent | null {
  const params = entry.notice.params as Record<string, unknown>
  const project = entry.place !== null && 'project' in entry.place ? entry.place.project : typeof params.project === 'string' ? params.project : null
  const event = (kind: NotifyEventKind, subject: string, fields: Partial<NotifyEvent> = {}): NotifyEvent => ({
    kind,
    key: `${kind}|${project ?? ''}|${subject}`,
    project,
    task: null,
    chat: null,
    notice: entry.notice,
    question: null,
    action: null,
    at: entry.at,
    ...fields,
  })
  switch (entry.notice.code) {
    case 'eventLog.ask': {
      const task = String(params.task)
      const session = input.sessions.find((each) => each.task === task && each.asking && each.ask !== null)
      const ask = session?.ask ?? null
      const first = ask?.questions[0]
      const single = ask !== null && ask.permission === undefined && ask.questions.length === 1 && first?.multiSelect === false
      const action: NotifyAction | null =
        single && project !== null
          ? { kind: 'answer', project, task, sessionId: session!.sessionId, ask: ask.id, question: first.question, options: first.options.map((option) => option.label) }
          : null
      return event('ask', `${task}|${ask?.id ?? ''}`, { task, question: first?.question ?? null, action })
    }
    // A session that asks in words has no options to press (BTN-2137): its chat is where it is answered.
    case 'eventLog.waits': {
      const task = String(params.task)
      return event('ask', `${task}|stop|${String(params.at)}`, { task, question: params.text === '' ? null : String(params.text) })
    }
    // Unattended mode skipped the task (BTN-2139). An open question card has a notification of its own already.
    case 'eventLog.skipped': {
      const task = String(params.task)
      if (input.sessions.some((each) => each.sessionId === params.session && each.asking && each.ask !== null)) return null
      return event('ask', `${task}|skip|${String(params.at ?? entry.at)}`, { task, question: params.text === '' ? null : String(params.text) })
    }
    case 'eventLog.push': {
      const text = String(params.text)
      if (typeof params.chat === 'string') {
        const chat = { id: params.chat, name: typeof params.name === 'string' ? params.name : null }
        return event('push', `${chat.id}|${text}`, { chat })
      }
      const task = String(params.task)
      return event('push', `${task}|${text}`, { task })
    }
    // A secret is given only on the page (BTN-2075), and so is a yes to a browser (BTN-2209): the notification opens it, with no action and no question.
    case 'eventLog.consent':
    case 'eventLog.secret': {
      const secret = entry.notice.code === 'eventLog.consent' ? consentKey(String(params.id)) : String(params.secret)
      if (typeof params.chat === 'string') {
        const chat = { id: params.chat, name: typeof params.chatName === 'string' ? params.chatName : null }
        return event('ask', `${chat.id}|secret|${secret}`, { chat })
      }
      const task = String(params.task)
      return event('ask', `${task}|secret|${secret}`, { task })
    }
    // A chat answers through its own window, not the chain's answer: the notification only opens it.
    case 'eventLog.chatAsk': {
      const id = String(params.chat)
      const ask = input.sessions.find((each) => each.task === id && each.asking && each.ask !== null)?.ask ?? null
      const chat = { id, name: typeof params.name === 'string' ? params.name : null }
      return event('ask', `${id}|${ask?.id ?? ''}`, { chat, question: ask?.questions[0]?.question ?? null })
    }
    case 'eventLog.chainHeld':
      return event('chainHeld', String(params.project))
    case 'eventLog.chainAtStop':
      return event('chainAtStop', String(params.project))
    case 'eventLog.limit': {
      const other = switchable(input.account)
      return event(other === null ? 'limitWait' : 'limitSwitch', String(params.project), { action: other })
    }
    case 'eventLog.red': {
      const commit = String(params.commit)
      const landed = (project === null ? [] : (input.fixes[project] ?? [])).filter((fix) => fix.end?.how === 'landed').at(-1)
      const kind = landed?.end?.commit != null && sameCommit(landed.end.commit, commit) ? 'fixRed' : 'red'
      return event(kind, commit)
    }
    case 'eventLog.signInEnds':
      // A machine's folder is its own sign-in, whatever its account is called on the hub (BTN-2602).
      return event('signInEnds', `${params.on === undefined ? '' : `${String(params.on)}|`}${String(params.key)}|${String(params.at)}`)
    // The last day's message replaces the first one on a phone: the end alone is the key.
    case 'eventLog.resetEnds':
      return event('resetEnds', String(params.at))
    case 'eventLog.chainEnded':
      return event('queueEmpty', String(params.project))
    // The key is the kind alone: on a phone a new day's report replaces the last one nobody opened.
    case 'eventLog.report':
      return event('report', String(params.kind))
    case 'eventLog.update':
      return event('update', String(params.version))
    default:
      return null
  }
}

/**
 * An account the chain could go on with after a limit: of an agent whose account has spent its limit, not active,
 * signed in, its own limits not spent, and one `switchProblem` lets through; `null` — none.
 */
export function switchable(view: AccountView): SwitchAction | null {
  const exhausted = view.accounts.filter((entry) => exhaustedReset(entry.limits) !== null)
  const agents = new Set(exhausted.map((entry) => entry.agent))
  const other = view.accounts.find((entry) => agents.has(entry.agent) && exhaustedReset(entry.limits) === null && switchProblem(view, entry.key) === undefined)
  if (other === undefined) return null
  const spent = exhausted.find((entry) => entry.key === view.active && entry.agent === other.agent) ?? exhausted.find((entry) => entry.agent === other.agent)!
  return { kind: 'switch', account: other.key, name: accountNameOf(other, view.accounts), from: view.active, spent: spent.key }
}
