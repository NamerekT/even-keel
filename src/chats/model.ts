import type { AskAnswers } from '../sessions/ask.js'
import { BOOT_WAIT_MS } from '../sessions/boot.js'
import { plainNotes } from '../sessions/page-note.js'
import { nameOfPath } from '../sessions/quote-note.js'
import type { SessionView } from '../state.js'

/**
 * A project's chat (BTN-1229, `docs/sessions/project-chats.md`): a session without a task that Even Keel starts from the
 * page in the project's checkout. Its account, model and effort are chosen at its creation and never change.
 */
export interface ChatRecord {
  /** Also the name its sessions start under (`chat-<hex>`): the session monitor finds them by it. */
  id: string
  project: string
  /** The agent of the chosen account (`src/agent/adapters.ts`). */
  agent: string
  /** The account folder the chat runs on. */
  account: string
  /** The model as the agent's CLI takes it; `null` — the agent's default. */
  model: string | null
  effort: string | null
  /** The title the CLI gave the session (`custom-title`, `ai-title`); `null` — none yet. */
  title: string | null
  /**
   * The name the user gave the chat in its window (BTN-1774), over `title`: the sweep rewrites `title` from the
   * transcript and never this. `null` — none, the title is the automatic one.
   */
  name: string | null
  /** The user's first message: the title until the CLI gives one. */
  first: string | null
  /** What the user wrote through Even Keel, newest last, for the archive's search; cut from the head at `SAID_CHARS`. */
  said: string
  /** The last message of the chat as last seen, kept for the archive. */
  last: ChatMessage | null
  /** The chat's session; `null` — no message sent yet, no process held. */
  sessionId: string | null
  /** The machine its session runs on, which every later call goes to; `null` — no session yet. */
  machine: string | null
  createdAt: string
  /** The last message or action of the chat: 24 hours later it goes to the archive. */
  lastAt: string
  /** When the user last opened the chat; `null` — never. */
  readAt: string | null
  archivedAt: string | null
  /** The chat that continued this one in a new session (BTN-1232). */
  successor: string | null
  /** The chat this one goes on from (BTN-1232). */
  previous: string | null
  /**
   * The chat's first prompt. One that goes on from another (BTN-1232) keeps it before its session is launched: a restart
   * of the service in between launches it again with the same message. Every chat keeps it after the launch too, until
   * the session's transcript holds anything (EKR-200): Continue of a first turn broken off before that sends it again
   * (`unsentOf`). `null` — nothing waits.
   */
  pending: string | null
  /**
   * The hand-over of a chat continued early from the old one's menu (BTN-1776): the head of its first prompt — the old
   * chat's last turns and transcript, `handoverOf` — which goes with the user's first message and is cleared once its
   * session is launched. `null` — nothing waits.
   */
  handover: string | null
  /**
   * Its own choice of packages over the project's set (BTN-1696): `true` on, `false` off, a package not named — as the
   * project has it. Chosen at its creation, like the account.
   */
  packages: Record<string, boolean>
}

export type ChatSpeaker = 'user' | 'agent' | 'ask'

export interface ChatMessage {
  from: ChatSpeaker
  text: string
  at: string
}

/**
 * What the chat is doing, for the colour of its card: `new` — no message sent yet; `starting` — its session is being
 * launched; `working`; `waiting` — it waits for the user (a question, a permission); `answered` — its turn ended and its
 * cache is warm; `cold` — the cache went cold; `error` — a limit or an error ended its turn; `archived`.
 */
export type ChatState = 'new' | 'starting' | 'working' | 'waiting' | 'answered' | 'cold' | 'error' | 'archived'

/** A chat as the page lists it. */
export interface ChatCard {
  id: string
  project: string
  title: string | null
  agent: string
  account: string
  model: string | null
  /** The catalogue's name of `model`, when the session answers with it (`SessionView.modelTitle`). */
  modelTitle?: string
  effort: string | null
  state: ChatState
  /** The context fill in tokens and the model's window; `null` — unknown, no session yet. */
  context: { tokens: number; window: number | null } | null
  last: ChatMessage | null
  lastAt: string
  /** What the list goes by (`raisedOf`, BTN-2271): the last time its turn was over, it asked or the user wrote. */
  raisedAt: string
  /** The last message is the agent's and the user has not opened the chat since. */
  unread: boolean
  sessionId: string | null
  archivedAt: string | null
  successor: string | null
  /** The chat this one goes on from: its window links it as "Continued from …" (BTN-1232). */
  previous: string | null
  /**
   * On an archive page (BTN-2072): its newest continuation, the chats whose `previous` it is, and their number; absent
   * — none.
   */
  continued?: { id: string; title: string | null; count: number }
  /** Its own choice of packages (`ChatRecord.packages`), where "Continue in new session" starts (BTN-2051); absent — none. */
  packages?: Record<string, boolean>
  /** The machine it runs on (BTN-1614); absent — an older service. */
  machine?: string
  /** Its state is `waiting` because a restart broke its last turn off (`SessionView.cutOff`, EKR-192). */
  cutOff?: true
  /** The broken-off turn is its first, and its message never reached the session: Continue sends it again (`unsentOf`). */
  unsent?: true
}

/** The last choice of a new chat in a project, offered first in the window of a new session. */
export interface ChatChoice {
  account: string
  model: string | null
  effort: string | null
  /** The chat's own choice of packages (`ChatRecord.packages`); absent — none of its own. */
  packages?: Record<string, boolean>
  /** The machine the chat went to (BTN-1710), offered first while it can take one; absent — a choice kept before. */
  machine?: string
}

/** Why a machine cannot take a new chat of the project: off the link, or no folder of the project there. */
export type ChatMachineBlock = 'offline' | 'noFolder'

/** A machine of the "New session" window (BTN-1614, query `chats/machines`). */
export interface ChatMachine {
  id: string
  name: string
  own: boolean
  block: ChatMachineBlock | null
  /**
   * Its account folders with the limits the hub has for them, as its panel shows them; `null` for the own machine,
   * whose accounts the page has live, and for one elsewhere not read since the hub started.
   */
  accounts: import('../account/model.js').AccountView | null
}

export interface ChatMachines {
  machines: ChatMachine[]
  /** The machine a chat goes to when the window names none; `null` — none can take it now. */
  picked: string | null
}

/** A page of the archive: `total` — the archived chats that match, `page` — the one given, the last when the one asked is past the end. */
export interface ChatPage {
  chats: ChatCard[]
  total: number
  page: number
}

export const CHAT_PREFIX = 'chat-'
/** A chat with no message nor action for this long goes to the archive, in any state (BTN-1230). */
export const ARCHIVE_AFTER_MS = 24 * 60 * 60 * 1000
/** The most chats one page of the archive may ask for. */
export const ARCHIVE_PAGE_MAX = 100
/** The longest `said` kept: the archive's search reads the newest words. */
export const SAID_CHARS = 20_000
/** The longest message text a card keeps. */
export const LAST_CHARS = 1_000
/** The longest name the user gives a chat (BTN-1774). */
export const NAME_CHARS = 200
/** A turn ended with no cache window known is taken as cold after Claude's shortest cache. */
const COLD_AFTER_MS = 5 * 60 * 1000
/** States whose session works or waits for the user: never stopped to make room (BTN-1653). */
const BUSY: ReadonlySet<ChatState> = new Set(['starting', 'working', 'waiting'])

export interface LiveChat {
  id: string
  state: ChatState
  lastAt: string
  /** `unansweredOf`, or a message is on its way into the session. */
  unanswered?: boolean
}

/**
 * The live chats of a machine to stop so that one more fits under `ceiling` (BTN-1653): the idle ones, the longest idle
 * first; fewer, none at all, when the rest work, wait or owe an answer — the ceiling never holds a chat back.
 */
export function roomFor(live: readonly LiveChat[], ceiling: number): string[] {
  const over = live.length + 1 - ceiling
  if (over <= 0) return []
  return live
    .filter((chat) => !BUSY.has(chat.state) && chat.unanswered !== true)
    .sort((a, b) => Date.parse(a.lastAt) - Date.parse(b.lastAt))
    .slice(0, over)
    .map((chat) => chat.id)
}

export function isChatName(name: string | undefined): boolean {
  return name !== undefined && /^chat-[0-9a-f]{12}$/.test(name)
}

/** The session is a project chat's, as the monitor found it by its name: its hooks get the chat's mail (BTN-1346). */
export function isChatSession(views: readonly Pick<SessionView, 'task' | 'sessionId'>[], sessionId: string): boolean {
  return views.some((view) => view.sessionId === sessionId && isChatName(view.task))
}

/** The moment of the chat's last message or action: its record's, or later, its session's. */
export function lastAtOf(chat: Pick<ChatRecord, 'lastAt'>, view: Pick<SessionView, 'lastActivityAt'> | undefined): string {
  const seen = view?.lastActivityAt
  return seen != null && Date.parse(seen) > Date.parse(chat.lastAt) ? seen : chat.lastAt
}

export function archiveDue(lastAt: string, now: Date): boolean {
  return now.getTime() - Date.parse(lastAt) >= ARCHIVE_AFTER_MS
}

type WordsView = Pick<SessionView, 'feed' | 'ask' | 'lastActivityAt' | 'startedAt'>

/** The user wrote `message` less than `BOOT_WAIT_MS` ago, or the session that has nothing yet came up less than that ago. */
function recent(message: ChatMessage, view: WordsView | undefined, now: Date): boolean {
  const booted = view !== undefined && view.feed.length === 0 ? Date.parse(view.startedAt) : 0
  return now.getTime() - Math.max(Date.parse(message.at), booted) < BOOT_WAIT_MS
}

/**
 * The record's last message is the user's and the session's transcript does not hold it yet (EKR-257): between a send
 * and its turn the session looks idle. No longer than `BOOT_WAIT_MS`, so a message that got lost holds nothing for good.
 */
function untaken(chat: Pick<ChatRecord, 'last'>, view: WordsView | undefined, now: Date): boolean {
  if (chat.last?.from !== 'user' || !recent(chat.last, view, now)) return false
  const seen = lastMessageOf(view)
  return seen === null || (seen.from !== 'ask' && Date.parse(chat.last.at) > Date.parse(seen.at))
}

/** The chat's last message: its session's, unless the user's newer one has not reached the transcript (`untaken`). */
export function lastWordOf(chat: Pick<ChatRecord, 'last'>, view: WordsView | undefined, now: Date): ChatMessage | null {
  return untaken(chat, view, now) ? chat.last : (lastMessageOf(view) ?? chat.last)
}

/**
 * The user's last message has no answer yet (EKR-257): its session is not stopped, however idle its lamp, which lags
 * behind the turn. It ends with the answer, the turn's end or `BOOT_WAIT_MS`.
 */
export function unansweredOf(chat: Pick<ChatRecord, 'last'>, view: (WordsView & Pick<SessionView, 'turnEnded'>) | undefined, now: Date): boolean {
  if (untaken(chat, view, now)) return true
  const last = lastMessageOf(view)
  return last?.from === 'user' && view?.turnEnded !== true && recent(last, view, now)
}

type StateView = WordsView & Pick<SessionView, 'lamp' | 'asking' | 'waitingFor' | 'startupDialog' | 'apiErrorKind' | 'cache' | 'cutOff'>

/**
 * A turn a restart broke off (`SessionView.cutOff`, EKR-192) waits for the user whatever its cache: the chat is never
 * answered without an answer, nor stopped as cold, which would drop the mark and its Continue. So does one with a
 * secret request or a browser's consent open (`cardAsked`, BTN-2397, BTN-2399): Claude Code moves the held call to the
 * background after 2 minutes, and the session's turn is over while its card still waits.
 */
export function stateOf(chat: Pick<ChatRecord, 'sessionId' | 'archivedAt' | 'last'>, view: StateView | undefined, starting: boolean, now: Date, cardAsked = false): ChatState {
  if (chat.archivedAt !== null) return 'archived'
  if (starting) return 'starting'
  if (chat.sessionId === null) return 'new'
  if (cardAsked) return 'waiting'
  if (view === undefined) {
    // The launch can finish before the machine publishes its first session view.
    return untaken(chat, view, now) ? 'starting' : 'cold'
  }
  if (view.asking || view.ask !== null || view.waitingFor !== null || view.startupDialog !== null || view.cutOff === true) return 'waiting'
  if (view.lamp === 'working') return 'working'
  if (view.lamp === 'limit' || view.lamp === 'error') return 'error'
  if (view.apiErrorKind !== null && view.apiErrorKind !== 'transient') return 'error'
  if (untaken(chat, view, now)) return view.feed.length === 0 ? 'starting' : 'working'
  if (view.cache !== null) return Date.parse(view.cache.until) > now.getTime() ? 'answered' : 'cold'
  const at = view.lastActivityAt
  return at !== null && now.getTime() - Date.parse(at) < COLD_AFTER_MS ? 'answered' : 'cold'
}

/** What a reply says on a chat's card (BTN-2595): its words, else the names of its files, else what it chose; `''` — nothing. */
export function replyWords(words: string, files: readonly string[] = [], answers: AskAnswers = {}): string {
  return words.trim() || files.map(nameOfPath).join(', ') || Object.values(answers).filter((answer) => answer.trim() !== '').join(', ')
}

/** The session's last message from its recent lines: the user's words, the agent's text, or the question it asks. */
export function lastMessageOf(view: Pick<SessionView, 'feed' | 'ask' | 'lastActivityAt'> | undefined): ChatMessage | null {
  if (view === undefined) return null
  const question = view.ask?.questions[0]?.question
  if (question !== undefined) return { from: 'ask', text: cut(question), at: view.lastActivityAt ?? new Date(0).toISOString() }
  for (let index = view.feed.length - 1; index >= 0; index -= 1) {
    const line = view.feed[index]!
    if (line.kind === 'text' && line.text.trim() !== '') return { from: 'agent', text: cut(line.text), at: line.at }
    if (line.kind !== 'prompt' && line.kind !== 'answer') continue
    const said = replyWords(line.words ?? plainNotes(line.text), line.files, line.answers?.answers)
    if (said !== '') return { from: 'user', text: cut(said), at: line.at }
  }
  return null
}

export function cut(text: string, chars = LAST_CHARS): string {
  const trimmed = text.trim()
  return trimmed.length <= chars ? trimmed : `${trimmed.slice(0, chars - 1)}…`
}

/** `said` with the new words at the end, cut from the head. */
export function withSaid(said: string, text: string): string {
  const words = text.trim()
  if (words === '') return said
  const next = said === '' ? words : `${said}\n${words}`
  return next.length <= SAID_CHARS ? next : next.slice(next.length - SAID_CHARS)
}

export function unreadOf(last: ChatMessage | null, readAt: string | null): boolean {
  if (last === null || last.from === 'user') return false
  return readAt === null || Date.parse(last.at) > Date.parse(readAt)
}

/** The page's order of the active chats: those that wait for the user first, then the last raised (`raisedAt`). */
export function sortActive(cards: ChatCard[]): ChatCard[] {
  return [...cards].sort((a, b) => Number(b.state === 'waiting') - Number(a.state === 'waiting') || Date.parse(b.raisedAt) - Date.parse(a.raisedAt))
}

/** The kept title, unless it is the chat id a session wrote as its name before BTN-1339 passed it over. */
export function keptTitleOf(chat: ChatRecord): string | null {
  return chat.title === chat.id ? null : chat.title
}

/** The chat's title as its card shows it: the user's name, the CLI's title, the first message; `null` — none yet. */
export function chatTitleOf(chat: ChatRecord): string | null {
  return chat.name ?? keptTitleOf(chat) ?? chat.first
}

/** The longest chat title a notification and the event log carry. */
const REF_NAME_CHARS = 100

/**
 * A chat as the event log and the notifications name it (BTN-2056): by its title, never by its id. `previous` — the
 * chat it continues: a notification of that one's question says "Continued in a new chat" (BTN-2073).
 */
export interface ChatRef {
  id: string
  project: string
  name: string | null
  previous?: string
}

export const chatRefOf = (chat: ChatRecord): ChatRef => {
  const title = chatTitleOf(chat)?.trim()
  return {
    id: chat.id,
    project: chat.project,
    name: title === undefined || title === '' ? null : cut(title, REF_NAME_CHARS),
    ...(chat.previous !== null && { previous: chat.previous }),
  }
}

/** `raisedAt` — the moment the active list goes by; an archived chat is in no such list and has its last event. */
export function cardOf(chat: ChatRecord, view: SessionView | undefined, starting: boolean, now: Date, raisedAt = chat.lastAt, cardAsked = false): ChatCard {
  const last = chat.archivedAt === null ? lastWordOf(chat, view, now) : chat.last
  const state = stateOf(chat, view, starting || (chat.pending !== null && chat.sessionId === null), now, cardAsked)
  return {
    id: chat.id,
    project: chat.project,
    title: chatTitleOf(chat),
    agent: chat.agent,
    account: chat.account,
    model: chat.model,
    ...(view?.modelTitle !== undefined && view.model === chat.model ? { modelTitle: view.modelTitle } : {}),
    effort: chat.effort,
    state,
    context: view === undefined ? null : { tokens: view.contextTokens, window: view.contextWindow },
    last,
    lastAt: lastAtOf(chat, view),
    raisedAt,
    unread: unreadOf(last, chat.readAt),
    sessionId: chat.sessionId,
    archivedAt: chat.archivedAt,
    successor: chat.successor,
    previous: chat.previous,
    ...(Object.keys(chat.packages).length > 0 && { packages: chat.packages }),
    ...(chat.machine !== null && { machine: chat.machine }),
    ...(state === 'waiting' && view?.cutOff === true && { cutOff: true as const, ...(unsentOf(chat, view) !== null && { unsent: true as const }) }),
  }
}

/**
 * The chat's first prompt when a restart broke its first turn off before the session's transcript held anything
 * (EKR-200): the model never saw the message, so Continue sends it again in place of `CHAT_CUT_OFF_REPLY`, which would
 * only ask it to finish an answer to a message it does not know. `null` — the transcript holds the turn, or none is kept.
 */
export function unsentOf(chat: Pick<ChatRecord, 'sessionId' | 'pending'>, view: Pick<SessionView, 'cutOff' | 'feed'> | undefined): string | null {
  return chat.sessionId !== null && chat.pending !== null && view?.cutOff === true && view.feed.length === 0 ? chat.pending : null
}
