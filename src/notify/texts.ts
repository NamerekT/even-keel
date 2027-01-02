import { signInPath } from '../account/sign-in-address.js'
import type { Language } from '../language.js'
import { REPORT_PARAM } from '../reports/model.js'
import type { NotifyEvent } from './classify.js'
import type { Closing } from './closing.js'
import type { NotifyEventKind, NotifyPreview } from './model.js'
import { reportText } from './report-text.js'
import { resetText } from './reset-text.js'

/**
 * The texts of the messages a channel sends, in the language of the settings. The server cannot load the page's Russian
 * texts, so the few a message needs are here.
 */
const TEXTS = {
  en: {
    events: {
      ask: 'A session waits for your answer',
      push: 'A session asks for attention',
      chainHeld: 'The chain stopped',
      chainAtStop: 'The chain reached a stop',
      limitSwitch: 'The limit is spent, another account is free',
      limitWait: 'The limit is spent, no other account is free',
      red: 'main is red',
      fixRed: 'The fix of main is red too',
      signInEnds: 'A sign-in ends soon',
      resetEnds: 'A limit reset burns soon',
      report: 'A report is ready',
      queueEmpty: 'The queue is empty',
      update: 'A new version of Even Keel',
    },
    /** An `ask` of a task unattended mode skipped (BTN-2139). */
    skipped: 'The task is skipped, its session waits for your answer',
    /** The names of an `ask` whose session stopped on an error: there is nothing to answer (BTN-2731). */
    failed: 'The session stopped on an error',
    skippedFailed: 'The task is skipped, its session stopped on an error',
    /** The names of an `ask` that no words answer: it is given on the page (BTN-2859). */
    secret: 'A session waits for a secret',
    consent: "A session's browser waits for your permission",
    /** A sign-in that ends soon: its account, the machine of a folder elsewhere, the day. */
    signIn: (account: string, machine: string | null, day: string) => `${account}${machine === null ? '' : ` on ${machine}`}, until ${day}`,
    waiting: 'Even Keel waits for you',
    digest: (count: number) => `While it was quiet: ${count} ${count === 1 ? 'event' : 'events'}`,
    test: 'A test message: this channel works',
    switchTo: (name: string) => `Switch to ${name}`,
    /** The one button of a question with more options than a notification has buttons. */
    openChat: 'Open the chat',
    /** The name a Web Push channel gets. */
    push: 'Browser and phone',
    /** The link of a one-way channel's message (ntfy, Discord, Slack). */
    onPage: 'Open on the page',
    chatOnPage: 'Open the chat on the page',
    webhook: 'Webhook',
    /** A project chat with no title yet. */
    chat: 'Chat',
    /** What a closed event's notification says instead, on every channel (BTN-2060, BTN-2073; `closingText`). */
    closings: {
      answered: 'Answered',
      ended: 'Session ended',
      archived: 'Chat archived',
      continued: 'Continued in a new chat',
      switched: (name: string) => `Switched to ${name}`,
      reset: 'Limit reset',
      resumed: 'Chain resumed',
      green: (branch: string) => `${branch} is green again`,
      signedIn: 'Signed in again',
      resetUsed: 'Reset used',
      resetExpired: 'Reset expired',
      stale: 'No longer current',
    },
  },
  ru: {
    events: {
      ask: 'Сессия ждёт ответа',
      push: 'Сессия просит внимания',
      chainHeld: 'Цепочка встала',
      chainAtStop: 'Цепочка дошла до стопа',
      limitSwitch: 'Лимит исчерпан, есть другой аккаунт',
      limitWait: 'Лимит исчерпан, других аккаунтов нет',
      red: 'Красный main',
      fixRed: 'Починка main тоже красная',
      signInEnds: 'Вход в аккаунт скоро истечёт',
      resetEnds: 'Сброс лимита скоро сгорит',
      report: 'Готов отчёт',
      queueEmpty: 'Очередь пуста',
      update: 'Новая версия Even Keel',
    },
    skipped: 'Задача пропущена, сессия ждёт ответа',
    failed: 'Сессия остановилась с ошибкой',
    skippedFailed: 'Задача пропущена, сессия остановилась с ошибкой',
    secret: 'Сессия ждёт секрет',
    consent: 'Браузер сессии ждёт разрешения',
    signIn: (account: string, machine: string | null, day: string) => `${account}${machine === null ? '' : ` на машине ${machine}`}, до ${day}`,
    waiting: 'Even Keel ждёт тебя',
    digest: (count: number) => `За тихие часы: событий — ${count}`,
    test: 'Пробное сообщение: канал работает',
    switchTo: (name: string) => `Переключить на ${name}`,
    openChat: 'Открыть чат',
    push: 'Браузер и телефон',
    onPage: 'Открыть на странице',
    chatOnPage: 'Открыть чат на странице',
    webhook: 'Вебхук',
    chat: 'Чат',
    closings: {
      answered: 'Отвечено',
      ended: 'Сессия завершена',
      archived: 'Чат в архиве',
      continued: 'Продолжен в новом чате',
      switched: (name: string) => `Переключено на ${name}`,
      reset: 'Лимит сбросился',
      resumed: 'Цепочка пошла',
      green: (branch: string) => `${branch} снова зелёный`,
      signedIn: 'Вход обновлён',
      resetUsed: 'Сброс потрачен',
      resetExpired: 'Сброс сгорел',
      stale: 'Уже не актуально',
    },
  },
} satisfies Record<Language, { events: Record<NotifyEventKind, string>; closings: Record<Closing['how'], string | ((name: string) => string)>; [key: string]: unknown }>

/** The words of a closed event's notification (BTN-2073): the same on Web Push and Telegram. */
export function closingText(closing: Closing, language: Language): string {
  const words = TEXTS[language].closings
  if (closing.how === 'switched') return words.switched(closing.name)
  if (closing.how === 'green') return words.green(closing.branch)
  return words[closing.how]
}

/** A choice a channel shows as a button; its `id` goes back to `NotifyActions.perform`. */
export interface NotifyChoice {
  id: string
  label: string
}

/**
 * One message to one channel. `action` — the id `NotifyActions.perform` knows it by, its choices, and `text` — a
 * question a channel may also answer in words (`NotifyActions.answerText`).
 */
export interface NotifyMessage {
  title: string
  body: string
  /**
   * The page's place of the event as a path of the page (`/p/<id>#SHOP-142`), `/` for none: a push opens it on the
   * page's own address, a channel outside the browser puts the page's address in front.
   */
  path: string
  action: { id: string; choices: NotifyChoice[]; text: boolean } | null
  /** "You are needed": a channel that can may make it louder. */
  urgent: boolean
  /** What the message is about, for a channel that sends data rather than text (the webhook). */
  source: MessageSource
  /**
   * The event's key and time (BTN-2060): a channel that can tags its notification with the key, so a repeat replaces
   * it, and shows the time; absent — a digest or a test.
   */
  stamp?: { key: string; at: string }
}

/**
 * The event a message tells of, or `digest` (the events held over the quiet hours) and `test` ("Check"). `project` —
 * its id and the name a person reads; `null` — not a project's event. `chat` — the project chat that asks, with
 * `task` `null` (BTN-2056).
 */
export interface MessageSource {
  event: NotifyEventKind | 'digest' | 'test'
  project: { id: string; name: string } | null
  task: string | null
  chat: { id: string; name: string | null } | null
}

export const TEST_SOURCE: MessageSource = Object.freeze({ event: 'test', project: null, task: null, chat: null })
export const DIGEST_SOURCE: MessageSource = Object.freeze({ event: 'digest', project: null, task: null, chat: null })

/** The source of an event's message. */
export const sourceOf = (event: NotifyEvent, label: (project: string) => string): MessageSource => ({
  event: event.kind,
  project: event.project === null ? null : { id: event.project, name: label(event.project) },
  task: event.task,
  chat: event.chat,
})

export const textsOf = (language: Language) => TEXTS[language]

/** Where the page shows the event, as `placePath` of the page reads an event log entry's place. */
export function eventPath(event: NotifyEvent): string {
  if (event.kind === 'signInEnds') {
    // A notice of an older log names no folder.
    const { agent, folder, on } = (event.notice.params ?? {}) as { agent?: string; folder?: string; on?: string }
    return agent === undefined || folder === undefined ? '/accounts' : signInPath(agent, folder, on)
  }
  if (event.kind === 'limitSwitch' || event.kind === 'limitWait' || event.kind === 'resetEnds') return '/accounts'
  if (event.project === null) return '/'
  const project = `/p/${encodeURIComponent(event.project)}`
  // The hash of a chat's id opens its window over the project (BTN-2056).
  if (event.kind === 'report') return `${project}?${REPORT_PARAM}=${encodeURIComponent((event.notice.params as { reports: string[] }).reports.join(','))}`
  if (event.chat !== null) return `${project}#${encodeURIComponent(event.chat.id)}`
  if (event.task === null) return project
  return event.kind === 'ask' || event.kind === 'push' ? `${project}#${event.task}` : `${project}?task=${encodeURIComponent(event.task)}`
}

/** What the event comes with for "full": the question, the commit, the version, the account to switch to. */
function detailOf(event: NotifyEvent, language: Language): string {
  const params = event.notice.params as Record<string, unknown>
  if (event.notice.code === 'eventLog.secret') return String(params.secret)
  if (event.kind === 'ask') return event.question ?? ''
  if (event.kind === 'push') return String(params.text ?? '')
  if (event.kind === 'red' || event.kind === 'fixRed') return String(params.commit ?? '')
  if (event.kind === 'update') return String(params.version ?? '')
  if (event.kind === 'signInEnds') return textsOf(language).signIn(String(params.key), params.machine === undefined ? null : String(params.machine), String(params.at).slice(0, 10))
  if (event.kind === 'limitSwitch' && event.action?.kind === 'switch') return event.action.name
  return ''
}

/** The event's name: by its kind, but an `ask` also says what it waits for, whether its task is skipped and whether there is a question at all. */
function nameOf(event: NotifyEvent, language: Language): string {
  const texts = textsOf(language)
  if (event.notice.code === 'eventLog.secret') return texts.secret
  if (event.notice.code === 'eventLog.consent') return texts.consent
  const skipped = event.notice.code === 'eventLog.skipped'
  if ((event.notice.params as { failed?: unknown }).failed === true) return skipped ? texts.skippedFailed : texts.failed
  return skipped ? texts.skipped : texts.events[event.kind]
}

/**
 * The task's number names its project by itself; two projects of one key are told apart by what `projectLabel` puts
 * after it in brackets (BTN-2731).
 */
function taskTitle(task: string, project: string): string {
  const apart = project.indexOf(' (')
  return apart === -1 ? task : `${task}${project.slice(apart)}`
}

/**
 * The title and the text of an event's message by how much a notification says: everything, the project and the
 * event, or only that Even Keel waits — the last is what a lock screen shows of anything. `zone` — the person's
 * (`quiet.zone`), for a time in the text; `null` — not known.
 */
export function messageText(event: NotifyEvent, preview: NotifyPreview, language: Language, label: (project: string) => string, zone: string | null = null): Pick<NotifyMessage, 'title' | 'body'> {
  const texts = textsOf(language)
  if (preview === 'none') return { title: 'Even Keel', body: texts.waiting }
  const project = event.project === null ? 'Even Keel' : label(event.project)
  const name = nameOf(event, language)
  if (preview === 'event') return { title: project, body: name }
  if (event.kind === 'resetEnds') return resetText(event, language, zone)
  if (event.kind === 'report') return reportText(event, language, project)
  const detail = detailOf(event, language)
  const title = event.chat !== null ? `${project}: ${event.chat.name ?? texts.chat}` : event.task === null ? project : taskTitle(event.task, project)
  // A session's own words say it all: the event's name would only push them off a lock screen (BTN-2053).
  if (event.kind === 'push' && detail !== '') return { title, body: detail }
  return { title, body: detail === '' ? name : `${name}: ${detail}` }
}

/** The message that sums up the events held over the quiet hours: one line each, as `preview` lets. */
export function digestText(events: NotifyEvent[], preview: NotifyPreview, language: Language, label: (project: string) => string, zone: string | null = null): Pick<NotifyMessage, 'title' | 'body'> {
  const texts = textsOf(language)
  if (preview === 'none') return { title: 'Even Keel', body: texts.waiting }
  const lines = events.map((event) => {
    const { title, body } = messageText(event, preview, language, label, zone)
    return `${title}: ${event.kind === 'resetEnds' ? body.replaceAll('\n', ' ') : body}`
  })
  return { title: texts.digest(events.length), body: lines.join('\n') }
}
