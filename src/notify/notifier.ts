import type { EventEntry } from '../event-log/model.js'
import type { Language } from '../language.js'
import { fail, noticeOf, type NoticeError } from '../notice/notice.js'
import { ACTION_TTL_MS, type NotifyActions } from './actions.js'
import { classify, type ClassifyInput, type NotifyEvent } from './classify.js'
import type { ChatRef } from '../chats/model.js'
import { askClosing, closingOf, eventTag, PUSHED_KEPT, type ClosedMessage, type Closing, type PushedRecord } from './closing.js'
import { consentKey, type Hold, type Holds } from './holds.js'
import type { ChannelKinds } from './kinds.js'
import { NOTIFY_EVENTS, type ChannelHealth, type NotifyChannel, type NotifySettings, type NotifyView } from './model.js'
import { isQuiet } from './quiet.js'
import { closingText, DIGEST_SOURCE, digestText, eventPath, messageText, sourceOf, TEST_SOURCE, textsOf, type NotifyMessage } from './texts.js'

/** The same event again within this is the same news: one message for it. */
export const GLUE_MS = 30 * 60_000

/** An event held over the quiet hours, with the channels it was for: they get it in the digest at their end. */
export interface HeldEvent {
  event: NotifyEvent
  channels: string[]
}

export interface NotifierDeps {
  settings: () => NotifySettings
  language: () => Language
  /** A project as a text a person reads names it (`projectLabel`). */
  label: (project: string) => string
  /** The project's "Send" (`notify`): off — none of its events goes out. */
  projectOn: (project: string) => boolean
  input: () => ClassifyInput
  /** What the state last built says of the events with no question (`holdsOf`, BTN-2074). */
  holds: () => Holds
  actions: Pick<NotifyActions, 'issue' | 'ending' | 'settle'>
  /** The channel's secret (`notify.secrets`); `undefined` — none kept. */
  secret: (channel: string) => unknown
  /** Keeps the held events over a restart (`notify.held`). */
  hold: (held: HeldEvent[]) => void
  /** The notifications sent that a channel closes once their event is (`notify.pushed`), as kept. */
  pushed: PushedRecord[]
  keep: (pushed: PushedRecord[]) => void
  /** A channel's health changed: the page's state is stale. */
  changed: () => void
  log: (line: string) => void
  kinds: ChannelKinds
  now?: () => Date
}

/**
 * Notifications to outside channels (BTN-123, `docs/notify.md`): each entry of the event log a channel gets goes to the
 * channels whose column has it, once within `GLUE_MS`; in the quiet hours it is held and comes in one digest at their
 * end, "You are needed" at once if the settings say so.
 */
export class Notifier {
  private held: HeldEvent[]
  private readonly sent = new Map<string, number>()
  private readonly health: Record<string, ChannelHealth> = {}
  private pushed: PushedRecord[]
  /** The tasks and chats whose sessions the state has shown since the start, the active chats and the chains seen. */
  private readonly seen = { sessions: new Set<string>(), chats: new Set<string>(), projects: new Set<string>(), secrets: new Set<string>() }
  private chats: readonly ChatRef[] = []
  /** The tags of the events closed, by when (BTN-2157): the page takes their notifications off the shade. */
  private readonly closedTags = new Map<string, number>()

  constructor(held: HeldEvent[], private readonly deps: NotifierDeps) {
    this.held = [...held]
    this.pushed = [...deps.pushed]
  }

  private get kinds(): ChannelKinds {
    return this.deps.kinds
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date()
  }

  view(): Omit<NotifyView, 'push' | 'telegram'> {
    return { kinds: Object.keys(this.kinds), health: { ...this.health }, closed: [...this.closedTags.keys()] }
  }

  /**
   * A browser's notification of `tag` was swiped away or tapped (BTN-2157): the replacement once its event closes is
   * not sent to `device`, where it would only come back.
   */
  dismissed(tag: string, device: string): void {
    let changed = false
    this.pushed = this.pushed.map((record) => {
      if (eventTag(record.key) !== tag || record.dismissed?.includes(device) === true) return record
      changed = true
      return { ...record, dismissed: [...(record.dismissed ?? []), device] }
    })
    if (changed) this.deps.keep(this.pushed)
  }

  /** A channel reports its own health between messages (a bot whose poll fails, `null` — works again). */
  mark(id: string, error: NoticeError | null): void {
    const at = this.now().toISOString()
    this.health[id] = error === null ? { state: 'ok', error: null, at } : { state: 'failing', error: noticeOf(error), at }
    this.deps.changed()
  }

  /** An entry of the event log: `EventLog.listen`. */
  entry(entry: EventEntry): void {
    const event = classify(entry, this.deps.input())
    if (event === null || (event.project !== null && !this.deps.projectOn(event.project))) return
    const settings = this.deps.settings()
    const channels = settings.channels.filter((channel) => channel.events.includes(event.kind))
    if (channels.length === 0) return
    const time = this.now().getTime()
    const last = this.sent.get(event.key)
    if (last !== undefined && time - last < GLUE_MS) return
    this.sent.set(event.key, time)
    for (const [key, at] of this.sent) if (time - at >= GLUE_MS) this.sent.delete(key)
    const urgent = NOTIFY_EVENTS[event.kind].group === 'need'
    if (isQuiet(settings.quiet, this.now()) && !(urgent && settings.quiet.urgent)) {
      if (!this.held.some((each) => each.event.key === event.key)) this.held.push({ event, channels: channels.map((channel) => channel.id) })
      this.deps.hold(this.held)
      return
    }
    const message = this.messageOf(event, settings, urgent)
    const closes = this.closesOf(event, message)
    for (const channel of channels) {
      void this.deliver(channel, message).then((error) => {
        if (error === null && closes !== null && this.kinds[channel.kind]?.close !== undefined) this.record({ channel: channel.id, key: event.key, title: message.title, path: message.path, at: this.now().toISOString(), ...closes })
      })
    }
  }

  /** What closes the event's notification: its question answered, its switch gone, its state over; `null` — nothing does. */
  private closesOf(event: NotifyEvent, message: NotifyMessage): Pick<PushedRecord, 'ask' | 'action' | 'hold'> | null {
    if (event.notice.code === 'eventLog.waits') {
      const { session, at } = event.notice.params as { session: string; at: string }
      return event.project === null ? null : { ask: null, action: null, hold: { kind: 'stop', project: event.project, session, at } }
    }
    if (event.notice.code === 'eventLog.skipped') {
      const { task, session, at } = event.notice.params as { task: string; session: string; at?: string }
      return event.project === null || at === undefined ? null : { ask: null, action: null, hold: { kind: 'skip', project: event.project, task, session, at } }
    }
    if (event.notice.code === 'eventLog.secret') {
      const subject = event.task ?? event.chat?.id
      return subject === undefined ? null : { ask: { subject, ask: null, secret: String((event.notice.params as { secret: string }).secret) }, action: null }
    }
    if (event.notice.code === 'eventLog.consent') {
      const subject = event.task ?? event.chat?.id
      return subject === undefined ? null : { ask: { subject, ask: null, secret: consentKey((event.notice.params as { id: string }).id) }, action: null }
    }
    if (event.kind === 'ask') {
      const subject = event.task ?? event.chat?.id
      if (subject === undefined) return null
      const ask = this.deps.input().sessions.find((each) => each.task === subject && each.asking && each.ask !== null)?.ask?.id ?? null
      return { ask: { subject, ask }, action: null }
    }
    if (event.action?.kind === 'switch' && message.action !== null) return { ask: null, action: message.action.id }
    const hold = this.holdOf(event)
    return hold === null ? null : { ask: null, action: null, hold }
  }

  /** The state an event with no question told of (BTN-2074); `null` — news that does not end, or not known enough. */
  private holdOf(event: NotifyEvent): Hold | null {
    const project = event.project
    if (event.kind === 'signInEnds') {
      const params = event.notice.params as { key?: unknown; at: string; folder: string; on?: string }
      if (params.on !== undefined) return { kind: 'signIn', machine: params.on, account: params.folder, at: params.at }
      const accounts = this.deps.input().account.accounts
      const entry = accounts.find((each) => (each.name ?? each.key) === params.key && each.loginExpiresAt === params.at)
      return entry === undefined ? null : { kind: 'signIn', account: entry.key, at: entry.loginExpiresAt! }
    }
    if (event.kind === 'resetEnds') {
      const params = event.notice.params as { at: string; accounts: { key: string }[] }
      return { kind: 'reset', accounts: [...new Set(params.accounts.map((each) => each.key))], at: params.at }
    }
    if (project === null) return null
    if (event.kind === 'chainHeld' || event.kind === 'chainAtStop') return { kind: 'chain', project }
    if (event.kind === 'red' || event.kind === 'fixRed') return { kind: 'red', project }
    const active = this.deps.input().account.active
    if (event.kind === 'limitWait' && active !== '') return { kind: 'limit', project, account: active }
    return null
  }

  private record(record: PushedRecord): void {
    this.pushed = [...this.pushed.filter((each) => each.channel !== record.channel || each.key !== record.key), record]
    this.prune()
    this.deps.keep(this.pushed)
  }

  /**
   * A question's record goes after a day; a switch's stays until `review` closes it — its action goes after a day too;
   * a state's stays until it ends, a project removed or an account gone ending it too.
   */
  private prune(): void {
    const oldest = this.now().getTime() - ACTION_TTL_MS
    const channels = new Set(this.deps.settings().channels.map((channel) => channel.id))
    const kept = (each: PushedRecord) => each.action !== null || each.hold !== undefined || Date.parse(each.at) >= oldest
    this.pushed = this.pushed.filter((each) => channels.has(each.channel) && kept(each)).slice(-PUSHED_KEPT)
  }

  /**
   * The state was built anew (BTN-2060), with the active chats: the switches it made moot are withdrawn first, then a
   * notification whose event closed is replaced or cleared, once, on the channels it went to, with why (BTN-2073). A
   * session the state has not shown since the start says nothing of its question, a chain not shown nothing of its end.
   */
  review(chats: readonly ChatRef[] = []): void {
    const sessions = this.deps.input().sessions
    const holds = this.deps.holds()
    for (const session of sessions) this.seen.sessions.add(session.task)
    for (const chat of chats) this.seen.chats.add(chat.id)
    for (const project of Object.keys(holds.chains)) this.seen.projects.add(project)
    for (const key of holds.secrets) this.seen.secrets.add(key)
    this.chats = chats
    this.deps.actions.settle()
    this.pruneClosedTags()
    if (this.pushed.length === 0) return
    const before = this.pushed
    this.prune()
    const closed: { record: PushedRecord; closing: Closing }[] = []
    this.pushed = this.pushed.filter((record) => {
      const closing = closingOf(record, sessions, chats, this.seen, (id) => this.deps.actions.ending(id), holds, this.now())
      if (closing !== null) closed.push({ record, closing })
      return closing === null
    })
    if (this.pushed.length !== before.length) this.deps.keep(this.pushed)
    const language = this.deps.language()
    const channels = this.deps.settings().channels
    for (const { record, closing } of closed) {
      const channel = channels.find((each) => each.id === record.channel)
      const dismissed = record.dismissed === undefined ? {} : { dismissed: record.dismissed }
      if (channel !== undefined) void this.close(channel, { key: record.key, title: record.title, body: closingText(closing, language), path: record.path, ...dismissed })
      this.closedTags.delete(eventTag(record.key))
      this.closedTags.set(eventTag(record.key), this.now().getTime())
    }
    if (closed.length > 0) this.deps.changed()
  }

  /** A closed tag is told for a day, the push's TTL: no notification of its event can arrive later. */
  private pruneClosedTags(): void {
    const oldest = this.now().getTime() - ACTION_TTL_MS
    const before = this.closedTags.size
    for (const [tag, at] of this.closedTags) if (at < oldest) this.closedTags.delete(tag)
    while (this.closedTags.size > PUSHED_KEPT) this.closedTags.delete(this.closedTags.keys().next().value!)
    if (this.closedTags.size !== before) this.deps.changed()
  }

  /** How a question of a task or a chat closed, as of the last `review` (`askClosing`); Telegram's messages ask too. */
  askClosing(subject: string, ask: string | null): Closing | null {
    return askClosing(subject, ask, this.deps.input().sessions, this.chats, this.seen)
  }

  private async close(channel: NotifyChannel, closed: ClosedMessage): Promise<void> {
    try {
      await this.kinds[channel.kind]?.close?.(channel, this.deps.secret(channel.id), closed)
    } catch (error) {
      this.deps.log(`notify: a notification of ${channel.kind} channel ${channel.id} was not closed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  /** Each minute: the quiet hours over, the events held go out in one digest a channel. */
  tick(): void {
    if (this.held.length === 0) return
    const settings = this.deps.settings()
    if (isQuiet(settings.quiet, this.now())) return
    const held = this.held
    this.held = []
    this.deps.hold(this.held)
    for (const channel of settings.channels) {
      const events = held.filter((each) => each.channels.includes(channel.id)).map((each) => each.event)
      if (events.length === 0) continue
      const text = digestText(events, settings.preview, this.deps.language(), this.deps.label, settings.quiet.zone)
      void this.deliver(channel, { ...text, path: '/', action: null, urgent: false, source: DIGEST_SOURCE })
    }
  }

  /** "Check" of a channel's card: a test message; throws why it was not delivered. */
  async test(id: string): Promise<void> {
    const channel = this.deps.settings().channels.find((each) => each.id === id)
    if (channel === undefined) throw fail('notify.unknownChannel', { id })
    const message: NotifyMessage = { title: 'Even Keel', body: textsOf(this.deps.language()).test, path: '/', action: null, urgent: false, source: TEST_SOURCE }
    const error = await this.deliver(channel, message)
    if (error !== null) throw error
  }

  /** A channel removed: its lamp goes with it. */
  forget(id: string): void {
    delete this.health[id]
    this.held = this.held.map((each) => ({ ...each, channels: each.channels.filter((channel) => channel !== id) })).filter((each) => each.channels.length > 0)
    this.deps.hold(this.held)
    if (!this.pushed.some((each) => each.channel === id)) return
    this.pushed = this.pushed.filter((each) => each.channel !== id)
    this.deps.keep(this.pushed)
  }

  private messageOf(event: NotifyEvent, settings: NotifySettings, urgent: boolean): NotifyMessage {
    const language = this.deps.language()
    const text = messageText(event, settings.preview, language, this.deps.label, settings.quiet.zone)
    // An answer to a question one cannot read is no answer: only "full" offers it; a switch says what it does by itself.
    const offered = event.action !== null && (event.action.kind === 'answer' ? settings.preview === 'full' : settings.preview !== 'none')
    const action = offered ? this.deps.actions.issue(event.action!, textsOf(language).switchTo) : null
    return { ...text, path: eventPath(event), action, urgent, source: sourceOf(event, this.deps.label), stamp: { key: event.key, at: event.at } }
  }

  /** Sends and lights the channel's lamp; the error, or `null` — delivered. */
  private async deliver(channel: NotifyChannel, message: NotifyMessage): Promise<Error | null> {
    const at = this.now().toISOString()
    const kind = this.kinds[channel.kind]
    try {
      if (kind === undefined) throw fail('notify.unknownKind', { kind: channel.kind })
      await kind.send(channel, this.deps.secret(channel.id), message)
      this.health[channel.id] = { state: 'ok', error: null, at }
      this.deps.changed()
      return null
    } catch (error) {
      this.deps.log(`notify: ${channel.kind} channel ${channel.id} failed: ${error instanceof Error ? error.message : String(error)}`)
      this.health[channel.id] = { state: 'failing', error: noticeOf(error), at }
      this.deps.changed()
      return error instanceof Error ? error : new Error(String(error))
    }
  }
}
