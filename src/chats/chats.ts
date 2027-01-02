import { randomBytes } from 'node:crypto'
import { PROMPTS } from '../chain/prompts.js'
import { errorReason } from '../error-reason.js'
import type { Language } from '../language.js'
import type { ChatStart, MachineServices } from '../machine/services.js'
import { englishOf, fail, NoticeError, noticeOf, type Notice } from '../notice/notice.js'
import { replyPrompt, type AskAnswers } from '../sessions/ask.js'
import type { InboxFile } from '../sessions/inbox.js'
import { plainNotes, plainWords } from '../sessions/page-note.js'
import type { RaisedMoments } from '../sessions/raised.js'
import type { SessionView } from '../state.js'
import { carryTranscript } from './carry.js'
import {
  archiveDue,
  CHAT_PREFIX,
  cardOf,
  chatRefOf,
  chatTitleOf,
  cut,
  keptTitleOf,
  lastAtOf,
  lastWordOf,
  NAME_CHARS,
  replyWords,
  roomFor,
  sortActive,
  stateOf,
  unansweredOf,
  unsentOf,
  withSaid,
  type ChatCard,
  type ChatChoice,
  type ChatMachines,
  type ChatPage,
  type ChatRecord,
  type ChatRef,
} from './model.js'
import type { ChatPlace } from './places.js'
import { handoverOf, withHandover, type ChatPast, type PastWhere } from './prompt.js'
import type { ChatStore } from './store.js'

export type { ChatPlace } from './places.js'
export { TRANSCRIPT_COPY_BYTES } from './carry.js'

export interface ProjectChatsDeps {
  store: ChatStore
  /** The moments the active list goes by (BTN-2271). */
  raised: Pick<RaisedMoments, 'chat' | 'raise'>
  /**
   * The machine of a chat of the project and its folder there: `machine` when named, which must be able to take it,
   * else the own one, unless the project runs elsewhere only (`placeOf`, `src/chats/places.ts`); throws a notice.
   */
  placeOf: (project: string, machine?: string) => Promise<ChatPlace>
  /** The machines the "New session" window offers for the project (BTN-1614). */
  machines: (project: string) => Promise<ChatMachines>
  /** The commands to a machine connected now; `undefined` — off the link. */
  services: (machine: string) => Pick<MachineServices, 'chat' | 'chats'> | undefined
  /** The machine's sessions as the hub's mirror has them. */
  sessions: (machine: string) => SessionView[]
  /** Whether a card of the chat is open on the page: a secret request (BTN-2397) or its browser's consent (BTN-2399). */
  cardAsked: (chat: string) => boolean
  /** The machine's name as the page shows it, for a prompt that says where a transcript stayed. */
  machineName: (machine: string) => string
  /**
   * Whether a chat of the project with its own package choice brings the logbook package (BTN-1781): a renewal then
   * names the old session for its tools and carries no transcript. Absent — none does.
   */
  logbook?: (project: string, packages: Record<string, boolean>) => boolean
  /**
   * Whether a chat of the agent with its own package choice asks the user through the tasks server's `ask_user`: its
   * first prompt then says so (BTN-2179), in unattended mode too, which is not for chats. Absent — none does.
   */
  asks?: (project: string, agent: string, packages: Record<string, boolean>) => boolean
  /**
   * The account folders of the machine with their agents; `undefined` — not read yet. `held` — why no chat starts or
   * goes on in the folder (`chatBlock`).
   */
  accounts: (machine: string) => Array<{ key: string; agent: string; held?: Notice }> | undefined
  language: (project: string) => Language
  changed: () => void
  /** The chat went to the archive, `successor` going on with it (BTN-2075: the chat's secrets go or move with it). */
  archived?: (id: string, successor: string | null) => void
  log: (line: string) => void
  now: () => Date
  newId?: () => string
  /** The `chatSessions` setting, read at each launch: live chat sessions a machine keeps (BTN-1653). */
  ceiling: () => number
  /**
   * The hub's mailbox for a chat on a machine elsewhere (BTN-1930): its session's hooks ask the hub's page, so a message
   * for a turn at work goes there (`ChatSend.hubMail`). Absent — every machine posts into its own.
   */
  hubMail?: {
    elsewhere: (machine: string) => boolean
    post: (chat: string, sessionId: string, prompt: string) => void
  }
}

export interface ChatMessageIn {
  text: string
  answers?: AskAnswers
  files: InboxFile[]
  /** The page's id of the send, the same on its repeat: one whose answer was lost is not delivered twice (BTN-1847). */
  sendId?: string
  /** Continue of a broken-off turn (EKR-192): a first prompt the session never got goes in its place (`unsentOf`, EKR-200). */
  goOn?: true
}

/** How long a send's id is kept for a repeat of it. */
const SEND_KEPT_MS = 10 * 60 * 1000

/** The machine, folder, commands and agent of the account a chat goes on at (`renew`, `continueEarly`). */
interface ChatTarget {
  place: ChatPlace
  services: Pick<MachineServices, 'chat' | 'chats'>
  agent: string
}

const newChatId = (): string => CHAT_PREFIX + randomBytes(6).toString('hex')

/** The whole choice a call to the machine carries: it keeps nothing of a chat. */
const startOf = (chat: ChatRecord, prompt: string): Omit<ChatStart, 'account'> => ({
  model: chat.model,
  effort: chat.effort,
  prompt,
  ...(Object.keys(chat.packages).length > 0 && { packages: chat.packages }),
})
/** How long a session stopped as idle counts as stopped while the machine's view of it may still say it lives. */
const STOP_SEEN_MS = 2 * 60 * 1000

/**
 * The project chats on the hub (BTN-1230, `docs/sessions/project-chats.md`): the records, their sessions through the
 * machine of the project's folder, and the archive a day after a chat's last event.
 */
export class ProjectChats {
  /** The chats whose first session is being launched. */
  private readonly starting = new Set<string>()
  /** The chats with a message on its way into their session, by the count of them: a resume takes seconds (EKR-257). */
  private readonly sending = new Map<string, number>()
  /** The chats going on in a new session now (`renew`). */
  private readonly moving = new Set<string>()
  /** The chats whose session was stopped as idle (BTN-1653), with the time of the stop. */
  private readonly idled = new Map<string, number>()
  /** The sends of the last `SEND_KEPT_MS` by chat and the page's id, with their answer; a failed one is dropped. */
  private readonly sends = new Map<string, { at: number; answer: Promise<ChatCard> }>()

  constructor(private readonly deps: ProjectChatsDeps) {}

  /**
   * A new chat of the project with the choice, which becomes the project's offer for the next one; no session yet. It
   * runs on `machine` when the window named one (BTN-1614), else where `placeOf` puts it.
   */
  async create(project: string, choice: ChatChoice, named?: string): Promise<ChatCard> {
    const { machine } = await this.deps.placeOf(project, named)
    const account = this.accountOf(machine, choice.account)
    const chat = this.newRecord(project, account.agent, choice, machine, this.deps.now().toISOString())
    this.deps.store.setChoice(project, { ...choice, machine })
    this.deps.store.put(chat)
    this.deps.log(`chats: ${chat.id} of ${project} created on ${choice.account}`)
    this.deps.changed()
    return this.cardOf(chat)
  }

  /**
   * A pick of the "New session" window kept as the project's offer for the next chat at once, no chat made (BTN-2045):
   * the machine and the account are checked as `create` checks them.
   */
  async remember(project: string, choice: ChatChoice, named?: string): Promise<void> {
    const { machine } = await this.deps.placeOf(project, named)
    this.accountOf(machine, choice.account)
    this.deps.store.setChoice(project, { ...choice, machine })
  }

  /** The machines the "New session" window offers, with their accounts. */
  machines(project: string): Promise<ChatMachines> {
    return this.deps.machines(project)
  }

  choice(project: string): ChatChoice | null {
    return this.deps.store.choice(project)
  }

  /** The project's active chats, those that wait for the user first; of every project when none is named. */
  list(project?: string): ChatCard[] {
    return sortActive(this.deps.store.active(project).map((chat) => this.cardOf(chat)))
  }

  /** The last word of the project's archived chats; `null` — none. */
  archivedAt(project: string): string | null {
    return this.deps.store.archivedAt(project)
  }

  /** The active chats of every project as the event log names them (BTN-2056). */
  refs(): ChatRef[] {
    return this.deps.store.active().map(chatRefOf)
  }

  /** Page `page` of `size` of the project's archive, newest first, only the chats with `words` when given; each with its continuations. */
  async archived(project: string, words: string, page: number, size: number): Promise<ChatPage> {
    const found = await this.deps.store.archived(project, words, page, size)
    const continuations = await this.deps.store.continuations(found.chats.map((chat) => chat.id))
    return {
      chats: found.chats.map((chat) => {
        const next = continuations.get(chat.id) ?? []
        const last = next.at(-1)
        return { ...this.cardOf(chat), ...(last !== undefined && { continued: { id: last.id, title: chatTitleOf(last), count: next.length } }) }
      }),
      total: found.total,
      page: found.page,
    }
  }

  /** One chat, active or archived. */
  async card(id: string): Promise<ChatCard> {
    const chat = await this.deps.store.find(id)
    if (chat === undefined) throw fail('chats.unknown', {})
    return this.cardOf(chat)
  }

  /** The chats that went on from chat `id`, oldest first, active or archived: its window's "Continued in …" (BTN-2071). */
  async continuations(id: string): Promise<ChatCard[]> {
    const next = await this.deps.store.continuations([id])
    return (next.get(id) ?? []).map((chat) => this.cardOf(chat))
  }

  /**
   * The current session of the project's active chat, the logbook's caller (BTN-1890); `undefined` once the chat is
   * archived or renewed, and before its session starts.
   */
  sessionOf(project: string, id: string): string | undefined {
    const chat = this.deps.store.get(id)
    return chat === undefined || chat.project !== project || chat.successor !== null ? undefined : (chat.sessionId ?? undefined)
  }

  /** Whether the session is the current one of an active chat (`sessionOf`). */
  holds(sessionId: string): boolean {
    return this.deps.store.active().some((chat) => chat.sessionId === sessionId && this.sessionOf(chat.project, chat.id) === sessionId)
  }

  /**
   * The project of the active chat whose current session `sessionId` is, or whose name `named` the session monitor found
   * the session under before its launch answered: its hooks get that project's rules files (BTN-2201).
   */
  projectOf(sessionId: string, named?: string): string | undefined {
    const chat = this.deps.store.active().find((each) => each.sessionId === sessionId) ?? (named === undefined ? undefined : this.deps.store.get(named))
    return chat === undefined || chat.successor !== null ? undefined : chat.project
  }

  /** The project of a chat, active or archived. */
  async projectOfChat(id: string): Promise<string | undefined> {
    return (await this.deps.store.find(id))?.project
  }

  /** The active chats of every project with their machines, `null` before a chat's first session: whose pins still count (EKR-215). */
  placed(): { project: string; id: string; machine: string | null }[] {
    return this.deps.store.active().map(({ project, id, machine }) => ({ project, id, machine }))
  }

  /** A chat's own choice of packages over its project's set (BTN-1696), for its `/` menu (BTN-1716). */
  async packagesOf(id: string): Promise<Record<string, boolean>> {
    const chat = await this.deps.store.find(id)
    if (chat === undefined) throw fail('chats.unknown', {})
    return chat.packages
  }

  /**
   * The user's message: the chat's first one starts its session, a later one goes into it. A repeat of a send by its id
   * — the page lost the answer, say on a restart behind a proxy — gets the chat as it is now, or waits for the first
   * try; only a send whose first try failed goes again.
   */
  async send(id: string, message: ChatMessageIn): Promise<ChatCard> {
    if (message.sendId === undefined) return this.deliver(id, message)
    const now = this.deps.now().getTime()
    for (const [key, kept] of this.sends) if (now - kept.at > SEND_KEPT_MS) this.sends.delete(key)
    const key = `${id}\u0000${message.sendId}`
    const kept = this.sends.get(key)
    if (kept !== undefined) {
      const answered = await kept.answer.then(() => true, () => false)
      if (answered) {
        this.deps.log(`chats: ${id}: a repeat of the send ${message.sendId} is not delivered again`)
        return this.card(id)
      }
    }
    const answer = this.deliver(id, message)
    this.sends.set(key, { at: now, answer })
    answer.catch(() => this.sends.get(key)?.answer === answer && this.sends.delete(key))
    return answer
  }

  private async deliver(id: string, message: ChatMessageIn): Promise<ChatCard> {
    const chat = await this.active(id)
    if (this.starting.has(id)) throw fail('chats.starting', {})
    const machine = chat.machine ?? (await this.deps.placeOf(chat.project)).machine
    const services = this.deps.services(machine)
    if (services === undefined) throw fail('chats.noMachine', {})
    const view = this.viewOf(chat)
    // An answer to what a running session asks starts nothing: its turn is under way, and a refusal would hang it.
    const answering = view?.ask != null && message.text.trim() === '' && message.files.length === 0 && this.running(chat)
    if (!answering) this.refuseHeld(machine, chat.account)
    const folder = view?.cwd ?? (await this.deps.placeOf(chat.project, machine)).folder
    const files = await this.saveFiles(services, chat.project, folder, message.files)
    const language = this.deps.language(chat.project)
    const unsent = message.goOn === true ? unsentOf(chat, view) : null
    const said = replyPrompt({ from: 'page', answers: message.answers ?? {}, text: message.text, files }, view?.ask ?? null, language)
    // A chat continued early sends the old one's hand-over with its first message (BTN-1776).
    const prompt = unsent ?? (chat.sessionId === null ? this.firstPrompt(chat, chat.handover, said, language) : said)
    if (!this.running(chat)) await this.makeRoom(chat, machine)
    this.idled.delete(id)
    // Before the delivery: the answer may come before the launch returns.
    const sentAt = this.deps.now().toISOString()
    let sessionId: string
    if (chat.sessionId === null) {
      this.starting.add(id)
      this.deps.changed()
      try {
        sessionId = await services.chats.launch(chat.project, folder, id, { account: chat.account, ...startOf(chat, prompt) })
      } finally {
        this.starting.delete(id)
      }
      this.deps.log(`chats: ${id} of ${chat.project} started the session ${sessionId}`)
    } else {
      sessionId = await this.sendTo(services, machine, chat, prompt)
      if (unsent !== null) this.deps.log(`chats: ${id}: its first message, which a restart cut off before the session ${sessionId} got it, went again`)
      else this.deps.log(`chats: ${id}: the user's message went to the session ${sessionId}${files.length > 0 ? ` with ${files.length} file(s)` : ''}`)
    }
    const at = this.deps.now().toISOString()
    const { shown, full } = keptWordsOf(message, files)
    const kept = this.deps.store.get(id) ?? chat
    // A click on a permission card is no word of the chat, and the words of a message sent again are in the record already.
    const click = view?.ask?.permission !== undefined && message.text.trim() === '' && files.length === 0
    const words = unsent !== null
      ? { last: chat.last && { ...chat.last, at: sentAt } }
      : click ? {} : { first: chat.first ?? cut(shown), said: withSaid(chat.said, full), last: { from: 'user' as const, text: cut(shown), at: sentAt } }
    const next: ChatRecord = {
      ...kept,
      sessionId,
      machine,
      handover: null,
      // The first prompt waits until the session's transcript holds it (EKR-200).
      pending: chat.sessionId === null ? prompt : kept.pending,
      ...words,
      lastAt: at,
      readAt: at,
    }
    this.deps.store.put(next)
    if (unsent === null) this.deps.raised.raise(id, at)
    this.deps.changed()
    return this.cardOf(next)
  }

  /**
   * The mailbox's resume (`MailRelay.resume`, BTN-1346): the chat's messages the session's hooks missed at the end of its
   * turn go into it as a later message does. The user's words are in the record already, from their `send`. `false` —
   * the chat is gone, archived or on another session now, or its machine is off the link.
   */
  async resume(id: string, sessionId: string, prompt: string): Promise<boolean> {
    const chat = this.deps.store.get(id)
    if (chat === undefined || chat.sessionId !== sessionId || chat.machine === null) return false
    const services = this.deps.services(chat.machine)
    if (services === undefined) return false
    await this.sendTo(services, chat.machine, chat, prompt)
    this.deps.log(`chats: ${id}: the session ${sessionId} went on with the message its hooks missed at the end of its turn`)
    return true
  }

  /**
   * Invariant 1, exception 16 (BTN-2024): the continue after a sign-in from the chat's card, Even Keel's words the chat
   * keeps none of; `restart` — in a new process. `false` as `resume`.
   */
  async signedIn(id: string, sessionId: string, prompt: string, restart: boolean): Promise<boolean> {
    const chat = this.deps.store.get(id)
    if (chat === undefined || chat.sessionId !== sessionId || chat.machine === null) return false
    const services = this.deps.services(chat.machine)
    if (services === undefined) return false
    await this.carryOn(services, chat.machine, chat, prompt, restart ? 'restart' : 'typed')
    this.deps.log(`chats: ${id}: the session ${sessionId} went on after a sign-in${restart ? ' in a new process' : ''}`)
    return true
  }

  /**
   * Invariant 1, exception 6 (BTN-2401): the answer to a secret request given after the session's turn ended, in Even
   * Keel's words the chat keeps none of. Throws while the session or its machine cannot take it; `false` — the chat is
   * gone, archived or on another session now.
   */
  async secretAnswered(id: string, sessionId: string, prompt: string): Promise<boolean> {
    const chat = this.deps.store.get(id)
    if (chat === undefined || chat.sessionId !== sessionId || chat.machine === null) return false
    const services = this.deps.services(chat.machine)
    if (services === undefined) throw fail('chats.noMachine', {})
    await this.carryOn(services, chat.machine, chat, prompt, 'typed')
    return true
  }

  /** Even Keel's own words to the chat's session; the id it came up under is kept. */
  private async carryOn(services: Pick<MachineServices, 'chats'>, machine: string, chat: ChatRecord, prompt: string, how: 'typed' | 'restart'): Promise<void> {
    const went = await this.sendTo(services, machine, chat, prompt, how)
    const now = this.deps.store.get(chat.id)
    if (went === chat.sessionId || now === undefined || now.sessionId !== chat.sessionId) return
    this.deps.store.put({ ...now, sessionId: went })
    this.deps.changed()
  }

  /**
   * Invariant 1, exception 17 (BTN-2319): the chat's own choice of packages changed; its live session gets the set by
   * itself, with nothing said to it. Nobody waits for the session: a machine out of reach, or of a version with no such
   * command, takes the choice with the next message.
   */
  async choosePackages(id: string, packages: Record<string, boolean>): Promise<ChatCard> {
    const chat = await this.active(id)
    const next: ChatRecord = { ...chat, packages }
    this.deps.store.put(next)
    this.deps.changed()
    const services = next.sessionId === null || next.machine === null ? undefined : this.deps.services(next.machine)
    void services?.chats.choose(id, packages).catch((error: unknown) => {
      this.deps.log(`chats: ${id}: its session takes the new packages with the next message: ${errorReason(error)}`)
    })
    return this.cardOf(next)
  }

  /**
   * The chat's next message to its session on `machine`; one the machine leaves to the hub's mailbox goes there. `how` —
   * Even Keel's own words: the continue after a sign-in.
   */
  private async sendTo(services: Pick<MachineServices, 'chats'>, machine: string, chat: ChatRecord, prompt: string, how?: 'typed' | 'restart'): Promise<string> {
    const hub = how === undefined && this.deps.hubMail?.elsewhere(machine) === true ? this.deps.hubMail : undefined
    this.sending.set(chat.id, (this.sending.get(chat.id) ?? 0) + 1)
    const sent = await services.chats.send(chat.project, chat.id, { ...startOf(chat, prompt), ...(hub !== undefined && { hubMail: true as const }), ...(how !== undefined && { signIn: how }) }).finally(() => {
      const left = this.sending.get(chat.id)! - 1
      if (left === 0) this.sending.delete(chat.id)
      else this.sending.set(chat.id, left)
    })
    if (typeof sent === 'string') return sent
    if (hub === undefined) throw new Error(`the machine ${machine} left a message of ${chat.id} to a mailbox the hub does not keep for it`)
    hub.post(chat.id, sent.mailbox, prompt)
    this.deps.log(`chats: ${chat.id}: the message waits in the hub's mailbox for the working session ${sent.mailbox} on ${machine}`)
    return sent.mailbox
  }

  /**
   * The user's name of the chat from its window's head (BTN-1774), active or archived; an empty one brings back the
   * automatic title. Kept by Even Keel only: nothing goes to the session.
   */
  async rename(id: string, name: string): Promise<ChatCard> {
    const chat = await this.deps.store.find(id)
    if (chat === undefined) throw fail('chats.unknown', {})
    const next: ChatRecord = { ...chat, name: name.trim() === '' ? null : cut(name, NAME_CHARS) }
    this.deps.store.put(next)
    this.deps.changed()
    return this.cardOf(next)
  }

  /** The user opened the chat: what it said so far is read. */
  read(id: string): void {
    const chat = this.deps.store.get(id)
    if (chat === undefined) return
    this.deps.store.put({ ...chat, readAt: this.deps.now().toISOString() })
    this.deps.changed()
  }

  /**
   * Into the archive: its session is stopped (`docs/chain/exceptions.md`), its last message and title kept.
   * `successor` — the chat that goes on in a new session (BTN-1232). A stop that fails refuses the archive, unless
   * `anyway` (the archive a day after the last event): then it is a line in the log. A launch under way refuses it
   * (`chats.starting`): its end would keep the chat active again.
   */
  async archive(id: string, options: { successor?: string; anyway?: boolean } = {}): Promise<void> {
    const chat = await this.active(id)
    if (options.anyway !== true && (this.starting.has(id) || this.moving.has(id))) throw fail('chats.starting', {})
    try {
      await this.stop(chat)
    } catch (error) {
      if (options.anyway !== true) throw error
      this.deps.log(`chats: ${id}: the session ${chat.sessionId} was not stopped on its way to the archive: ${messageOf(error)}`)
    }
    this.putArchived(chat, options.successor ?? null)
    this.deps.changed()
  }

  /**
   * Deletes an empty chat for good (BTN-1775): one with no session, none being launched, none pending and no hand-over
   * waiting (BTN-1776), so nothing of it runs or is kept anywhere but its record. Any other goes to the archive instead.
   */
  async remove(id: string): Promise<void> {
    const chat = await this.active(id)
    if (chat.sessionId !== null || chat.pending !== null || chat.handover !== null || this.starting.has(id) || this.moving.has(id)) throw fail('chats.hasSession', {})
    this.deps.store.remove(id)
    this.deps.log(`chats: ${id} of ${chat.project} deleted, it had no session`)
    this.deps.changed()
  }

  /**
   * "New session with this message" (BTN-1232): the chat goes on in a new chat with the choice, whose first prompt is the
   * old chat's last turns, its transcript and the message. The old session is stopped first: a stop that fails refuses
   * it and nothing changes. Then the new chat, its prompt pending, and the old one archived with it as the successor are
   * kept at once, and the new session launched; a restart in between launches it at the next sweep.
   * It goes on at `named` when the window named a machine (BTN-1711), else at the old chat's. At another machine the old
   * transcript is carried into the new one's folder (`carryTranscript`); with the old machine off the link there is
   * nothing to stop, read or carry there, and the prompt says where the transcript stayed. A new chat that brings the
   * logbook package (BTN-1781) gets neither: its prompt names the old session for the package's tools.
   */
  async renew(id: string, message: ChatMessageIn, asked: ChatChoice, named?: string): Promise<ChatCard> {
    const old = await this.active(id)
    // The window sends its packages, `{}` for none of its own (BTN-2051); a caller that sends none keeps the old chat's (BTN-1696).
    const choice: ChatChoice = asked.packages !== undefined || Object.keys(old.packages).length === 0 ? asked : { ...asked, packages: old.packages }
    if (this.starting.has(id) || this.moving.has(id)) throw fail('chats.starting', {})
    this.moving.add(id)
    try {
      const target = await this.targetOf(old, choice, named)
      const { place, services } = target
      const past = await this.pastOf(old)
      const files = await this.saveFiles(services, old.project, place.folder, message.files)
      const language = this.deps.language(old.project)
      const said = replyPrompt({ from: 'page', answers: message.answers ?? {}, text: message.text, files }, this.viewOf(old)?.ask ?? null, language)
      const { carried, where } = await this.release(old, target, past, choice)
      const at = this.deps.now().toISOString()
      const { shown, full } = keptWordsOf(message, files)
      const record = this.newRecord(old.project, target.agent, choice, place.machine, at)
      const handover = handoverOf(carried, language, where)
      const next: ChatRecord = {
        ...record,
        name: old.name,
        first: cut(shown),
        said: withSaid('', full),
        last: { from: 'user', text: cut(shown), at },
        previous: old.id,
        // Kept beside the prompt until the session is launched: a failed launch drops the prompt only (BTN-2830).
        handover,
        pending: this.firstPrompt(record, handover, said, language),
      }
      this.passOn(old, next, choice)
      return await this.launchPending(next, services, place.folder)
    } finally {
      this.moving.delete(id)
    }
  }

  /**
   * "Continue in new session…" of the chat's ⋯ menu (BTN-1776): `renew` ahead of a cold cache or a limit and without a
   * message. The old session is stopped and the old chat archived with the new one as its successor at once, a
   * transcript carried to another machine at once too, while the old one is on the link; the new chat keeps the
   * hand-over (`handoverOf`) and launches nothing until the user's first message, which `send` sends with it. An
   * archived chat is forked instead (`fork`).
   */
  async continueEarly(id: string, asked: ChatChoice, named?: string): Promise<ChatCard> {
    const old = this.deps.store.get(id) ?? (await this.deps.store.find(id))
    if (old === undefined) throw fail('chats.unknown', {})
    if (old.sessionId === null) throw fail('chats.noSession', {})
    const choice: ChatChoice = asked.packages !== undefined || Object.keys(old.packages).length === 0 ? asked : { ...asked, packages: old.packages }
    if (old.archivedAt !== null) return this.fork(old, choice, named)
    if (this.starting.has(id) || this.moving.has(id)) throw fail('chats.starting', {})
    this.moving.add(id)
    try {
      const target = await this.targetOf(old, choice, named)
      const past = await this.pastOf(old)
      const { carried, where } = await this.release(old, target, past, choice)
      const next: ChatRecord = {
        ...this.newRecord(old.project, target.agent, choice, target.place.machine, this.deps.now().toISOString()),
        name: old.name,
        previous: old.id,
        handover: handoverOf(carried, this.deps.language(old.project), where),
      }
      this.passOn(old, next, choice)
      this.deps.changed()
      return this.cardOf(next)
    } finally {
      this.moving.delete(id)
    }
  }

  /**
   * "Continue in a new session" of an archived chat (BTN-2072): a new chat with its hand-over, as `continueEarly` makes,
   * any number of times. The archived chat stays as it is: there is nothing to stop, and its `successor` keeps naming
   * the chat that replaced it; every fork names it as `previous`. Its last turns are read only on its own machine, so
   * a fork to another machine or with that one off the link refuses, unless the new chat brings the logbook package.
   */
  private async fork(old: ChatRecord, choice: ChatChoice, named?: string): Promise<ChatCard> {
    const logbook = this.deps.logbook?.(old.project, choice.packages ?? {}) === true
    const own = old.machine
    if (!logbook && own !== null && this.deps.services(own) === undefined) throw fail('chats.forkOffline', { machine: this.deps.machineName(own) })
    const target = await this.targetOf(old, choice, named)
    if (!logbook && own !== null && own !== target.place.machine) throw fail('chats.forkElsewhere', { machine: this.deps.machineName(own) })
    const past = await this.pastOf(old)
    const carried = logbook ? { sessionId: old.sessionId!, recent: past?.recent ?? [], transcript: null } : past
    const where: PastWhere = logbook ? { logbook: this.deps.machineName(own ?? target.place.machine) } : {}
    const next: ChatRecord = {
      ...this.newRecord(old.project, target.agent, choice, target.place.machine, this.deps.now().toISOString()),
      name: old.name,
      previous: old.id,
      handover: handoverOf(carried, this.deps.language(old.project), where),
    }
    this.deps.store.put(next)
    this.deps.log(`chats: the archived ${old.id} is forked into ${next.id} on ${choice.account}`)
    this.deps.changed()
    return this.cardOf(next)
  }

  /** Where a chat goes on (BTN-1711): `named` when the window named a machine, else the old chat's; throws a notice. */
  private async targetOf(old: ChatRecord, choice: ChatChoice, named?: string): Promise<ChatTarget> {
    const place = await this.deps.placeOf(old.project, named ?? old.machine ?? undefined)
    const account = this.accountOf(place.machine, choice.account)
    const services = this.deps.services(place.machine)
    if (services === undefined) throw fail('chats.noMachine', {})
    return { place, services, agent: account.agent }
  }

  /** The account folder of the machine a chat may start on; throws why it may not. */
  private accountOf(machine: string, key: string): { agent: string } {
    this.refuseHeld(machine, key)
    const account = this.deps.accounts(machine)?.find((each) => each.key === key)
    if (account === undefined) throw fail('chats.noAccount', { account: key })
    return account
  }

  /** Throws why no session starts or takes a new turn in the folder (BTN-2716); one not read yet holds nothing. */
  private refuseHeld(machine: string, key: string): void {
    const held = this.deps.accounts(machine)?.find((each) => each.key === key)?.held
    if (held !== undefined) throw new NoticeError(held)
  }

  /**
   * Stops the old session (exception 12) and, at another machine, carries its transcript there; the past the new chat's
   * prompt tells and the machine it stayed on. With the old machine off the link nothing is stopped or carried.
   */
  private async release(old: ChatRecord, { place, services }: ChatTarget, past: ChatPast | null, choice: ChatChoice): Promise<{ carried: ChatPast | null; where: PastWhere }> {
    const from = old.machine !== null && old.machine !== place.machine ? old.machine : null
    const gone = from !== null && this.deps.services(from) === undefined
    if (gone) this.deps.log(`chats: ${old.id}: the session ${old.sessionId} was not stopped: its machine ${from} is off the link`)
    else await this.stop(old)
    if (old.sessionId !== null && this.deps.logbook?.(old.project, choice.packages ?? {}) === true) {
      const carried = { sessionId: old.sessionId, recent: past?.recent ?? [], transcript: null }
      return { carried, where: { logbook: this.deps.machineName(old.machine ?? place.machine) } }
    }
    if (from === null || old.sessionId === null) return { carried: past, where: {} }
    // The old session is stopped by now: its transcript is whole.
    const copy = gone ? null : await carryTranscript(this.deps, old, from, services, place.folder)
    const carried = { sessionId: old.sessionId, recent: past?.recent ?? [], transcript: copy }
    return { carried, where: copy === null ? { stayedOn: this.deps.machineName(from) } : {} }
  }

  /**
   * Keeps the new chat and archives the old chat with it as the successor. The project's choice stays: only the "New
   * session" window and a new chat make it (BTN-2050).
   */
  private passOn(old: ChatRecord, next: ChatRecord, choice: ChatChoice): void {
    this.deps.store.put(next)
    this.putArchived(this.deps.store.get(old.id) ?? old, next.id)
    this.deps.log(`chats: ${old.id} goes on in ${next.id} on ${choice.account}`)
  }

  /**
   * Once a minute: keeps what the sessions said (the last message, its time, the title the agent gave), launches what a
   * restart left pending, stops the live sessions whose cache went cold (BTN-1653) and moves to the archive the chats
   * whose last event is a day old.
   */
  async sweep(): Promise<void> {
    const now = this.deps.now()
    for (const chat of this.deps.store.active()) {
      if (this.starting.has(chat.id)) continue
      if (chat.pending !== null && chat.sessionId === null) {
        await this.relaunch(chat).catch((error: unknown) => this.deps.log(`chats: ${chat.id}: the pending session did not start: ${messageOf(error)}`))
        continue
      }
      const view = this.viewOf(chat)
      const lastAt = lastAtOf(chat, view)
      if (archiveDue(lastAt, now)) {
        await this.archive(chat.id, { anyway: true }).catch((error: unknown) => this.deps.log(`chats: ${chat.id} did not go to the archive: ${messageOf(error)}`))
        continue
      }
      if (!this.moving.has(chat.id) && this.linked(chat) && this.running(chat) && stateOf(chat, view, false, now, this.deps.cardAsked(chat.id)) === 'cold' && !this.unanswered(chat)) await this.stopIdle(chat, 'its cache went cold')
      const title = await this.titleOf(chat)
      // A message sent while the title was read is in the record by now and must not give way to an older one.
      const kept = this.deps.store.get(chat.id) ?? chat
      const last = lastWordOf(kept, view, now)
      const pending = view !== undefined && view.feed.length > 0 ? null : chat.pending
      if (title === chat.title && lastAt === chat.lastAt && pending === chat.pending && JSON.stringify(last) === JSON.stringify(kept.last)) continue
      this.deps.store.put({ ...kept, title, last, lastAt: lastAtOf(kept, view), pending })
      this.deps.changed()
    }
  }

  /** The first prompt of the chat's session: how to ask (`ProjectChatsDeps.asks`), the hand-over, the user's words last. */
  private firstPrompt(chat: Pick<ChatRecord, 'project' | 'agent' | 'packages'>, handover: string | null, said: string, language: Language): string {
    const asking = this.deps.asks?.(chat.project, chat.agent, chat.packages) === true ? PROMPTS[language].askUser : null
    const before = [asking, handover].filter((part) => part !== null)
    return before.length === 0 ? said : withHandover(before.join('\n\n'), said, language)
  }

  private newRecord(project: string, agent: string, choice: ChatChoice, machine: string, at: string): ChatRecord {
    return {
      id: (this.deps.newId ?? newChatId)(),
      project,
      agent,
      account: choice.account,
      model: choice.model,
      effort: choice.effort,
      title: null,
      name: null,
      first: null,
      said: '',
      last: null,
      sessionId: null,
      machine,
      createdAt: at,
      lastAt: at,
      readAt: at,
      archivedAt: null,
      successor: null,
      previous: null,
      pending: null,
      handover: null,
      packages: choice.packages ?? {},
    }
  }

  private async saveFiles(services: Pick<MachineServices, 'chat'>, project: string, folder: string, files: InboxFile[]): Promise<string[]> {
    if (files.length === 0) return []
    const carried = files.map((file) => ({ name: file.name, data: Buffer.from(file.data).toString('base64') }))
    try {
      return await services.chat.saveInbox(project, folder, carried)
    } catch (error) {
      throw fail('answer.file', { name: files.map((file) => file.name).join(', ') }, { detail: (error as Error).message }, { cause: error })
    }
  }

  /** Stops the chat's session through its machine, mid-turn too (`docs/chain/exceptions.md`); throws why it did not. */
  private async stop(chat: ChatRecord): Promise<void> {
    if (chat.sessionId === null || chat.machine === null) return
    const services = this.deps.services(chat.machine)
    if (services === undefined) throw fail('chats.noMachine', {})
    await services.chats.stop(chat.id)
  }

  /**
   * The chat's session process is up: its launch is under way, or the machine's view of it is not `finished`. One
   * stopped as idle counts as stopped for `STOP_SEEN_MS`, while that view may still be the one from before the stop.
   */
  private running(chat: ChatRecord): boolean {
    if (this.starting.has(chat.id)) return true
    const stoppedAt = this.idled.get(chat.id)
    if (stoppedAt !== undefined) {
      if (this.deps.now().getTime() - stoppedAt < STOP_SEEN_MS) return false
      this.idled.delete(chat.id)
    }
    const view = this.viewOf(chat)
    return view !== undefined && view.lamp !== 'finished'
  }

  /** The user's message is on its way into the chat's session or has no answer yet: the session is not stopped (EKR-257). */
  private unanswered(chat: ChatRecord): boolean {
    // The sweep holds the records it began with: one of them may have got a message since.
    return this.sending.has(chat.id) || unansweredOf(this.deps.store.get(chat.id) ?? chat, this.viewOf(chat), this.deps.now())
  }

  /**
   * Before a session of `chat` comes up on `machine`: stops the machine's longest idle chat sessions over the
   * `chatSessions` ceiling (BTN-1653, exception 11). A stop that fails is a line in the log; the launch goes on.
   */
  private async makeRoom(chat: ChatRecord, machine: string): Promise<void> {
    const live = this.deps.store.active().filter((other) => other.id !== chat.id && other.machine === machine && this.running(other))
    const ceiling = this.deps.ceiling()
    const cards = live.map((other) => ({ id: other.id, state: this.cardOf(other).state, lastAt: lastAtOf(other, this.viewOf(other)), unanswered: this.unanswered(other) }))
    for (const id of roomFor(cards, ceiling)) {
      const other = live.find((each) => each.id === id)!
      await this.stopIdle(other, `${chat.id} starts on its machine past the ceiling of ${ceiling} live chat sessions`)
    }
  }

  /**
   * The chat's machine is on the link (BTN-2002): a cold chat on one off it keeps the last view of its session, and a
   * stop tried at every sweep would only log its failure; it is stopped once the machine is back.
   */
  private linked(chat: ChatRecord): boolean {
    return chat.machine === null || this.deps.services(chat.machine) !== undefined
  }

  /** Stops an idle chat's session; the chat stays active and its next message resumes it. */
  private async stopIdle(chat: ChatRecord, why: string): Promise<void> {
    try {
      await this.stop(chat)
      this.idled.set(chat.id, this.deps.now().getTime())
      this.deps.log(`chats: ${chat.id}: the session ${chat.sessionId} stopped: ${why}`)
    } catch (error) {
      this.deps.log(`chats: ${chat.id}: the session ${chat.sessionId} was not stopped (${why}): ${messageOf(error)}`)
    }
  }

  private putArchived(chat: ChatRecord, successor: string | null): void {
    this.idled.delete(chat.id)
    const view = this.viewOf(chat)
    const now = this.deps.now()
    this.deps.store.put({ ...chat, last: lastWordOf(chat, view, now), lastAt: lastAtOf(chat, view), archivedAt: now.toISOString(), successor, pending: null })
    this.deps.log(`chats: ${chat.id} of ${chat.project} went to the archive${successor === null ? '' : `, continued by ${successor}`}`)
    this.deps.archived?.(chat.id, successor)
  }

  /** What the machine knows of the chat's session; `null` — none, or the machine did not answer. */
  private async pastOf(chat: ChatRecord): Promise<ChatPast | null> {
    if (chat.sessionId === null || chat.machine === null) return null
    try {
      return (await this.deps.services(chat.machine)?.chats.past(chat.id, chat.sessionId)) ?? null
    } catch (error) {
      this.deps.log(`chats: ${chat.id}: its last turns were not read: ${messageOf(error)}`)
      return null
    }
  }

  /**
   * Launches the chat's pending prompt, which stays until the session's transcript holds it (EKR-200). A failed launch
   * drops it and keeps the hand-over for the user's next message. One a restart of the machine cut short keeps the
   * prompt instead: `relaunch` takes the session it started or launches it again (BTN-2830).
   */
  private async launchPending(chat: ChatRecord, services: Pick<MachineServices, 'chats'>, folder: string): Promise<ChatCard> {
    const prompt = chat.pending
    if (prompt === null) return this.cardOf(chat)
    if (chat.machine !== null) await this.makeRoom(chat, chat.machine)
    this.starting.add(chat.id)
    this.deps.changed()
    let sessionId: string
    try {
      // One left pending over a restart may find its folder held by now.
      if (chat.machine !== null) this.refuseHeld(chat.machine, chat.account)
      sessionId = await services.chats.launch(chat.project, folder, chat.id, { account: chat.account, ...startOf(chat, prompt) })
    } catch (error) {
      if (noticeOf(error).code === 'machine.commandInterrupted') {
        this.deps.log(`chats: ${chat.id}: a restart of its machine cut the launch short, the next sweep goes on with it`)
        return this.cardOf(chat)
      }
      this.deps.store.put({ ...(this.deps.store.get(chat.id) ?? chat), pending: null })
      throw error
    } finally {
      this.starting.delete(chat.id)
      this.deps.changed()
    }
    const next: ChatRecord = { ...(this.deps.store.get(chat.id) ?? chat), sessionId, machine: chat.machine, handover: null }
    this.deps.store.put(next)
    this.deps.log(`chats: ${chat.id} of ${chat.project} started the session ${sessionId}`)
    return this.cardOf(next)
  }

  /**
   * A pending prompt a restart left: the session the machine already knows under the chat's name is taken, else it is
   * launched; a machine off the link keeps it for the next sweep.
   */
  private async relaunch(chat: ChatRecord): Promise<void> {
    if (chat.machine === null) return
    const services = this.deps.services(chat.machine)
    if (services === undefined) return
    const known = await services.chats.past(chat.id)
    if (known !== null) {
      this.deps.store.put({ ...chat, sessionId: known.sessionId, handover: null })
      this.deps.log(`chats: ${chat.id}: its pending session ${known.sessionId} had started before the restart`)
      this.deps.changed()
      return
    }
    const place = await this.deps.placeOf(chat.project, chat.machine)
    await this.launchPending(chat, services, place.folder)
  }

  private async titleOf(chat: ChatRecord): Promise<string | null> {
    const kept = keptTitleOf(chat)
    if (chat.sessionId === null || chat.machine === null) return kept
    try {
      return (await this.deps.services(chat.machine)?.chats.title(chat.account, chat.sessionId, chat.id)) ?? kept
    } catch {
      return kept
    }
  }

  private async active(id: string): Promise<ChatRecord> {
    const chat = this.deps.store.get(id)
    if (chat !== undefined) return chat
    const archived = await this.deps.store.find(id)
    throw fail(archived === undefined ? 'chats.unknown' : 'chats.archived', {})
  }

  private viewOf(chat: ChatRecord): SessionView | undefined {
    if (chat.sessionId === null || chat.machine === null) return undefined
    const views = this.deps.sessions(chat.machine).filter((view) => view.task === chat.id)
    return views.find((view) => view.sessionId === chat.sessionId) ?? views.at(-1)
  }

  private cardOf(chat: ChatRecord): ChatCard {
    if (chat.archivedAt !== null) return cardOf(chat, undefined, this.starting.has(chat.id), this.deps.now())
    const view = this.viewOf(chat)
    return cardOf(chat, view, this.starting.has(chat.id), this.deps.now(), this.deps.raised.chat(chat.id, view, chat.createdAt), this.deps.cardAsked(chat.id))
  }
}

const messageOf = (error: unknown): string => englishOf(noticeOf(error))

/** A send as the chat's record keeps it: `shown` — what its card says, `full` — what the archive's search reads. */
const keptWordsOf = ({ text, answers }: ChatMessageIn, files: readonly string[]) => ({
  shown: replyWords(plainWords(text), files, answers),
  full: replyWords(plainNotes(text), files, answers),
})
