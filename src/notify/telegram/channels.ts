import { randomBytes, randomUUID } from 'node:crypto'
import type { Language } from '../../language.js'
import { fail, type NoticeError } from '../../notice/notice.js'
import { askOpen, type ActionOutcome, type NotifyActions } from '../actions.js'
import type { ClassifyInput } from '../classify.js'
import { STALE, type Closing } from '../closing.js'
import { closingText } from '../texts.js'
import type { ChannelKind } from '../kinds.js'
import { DEFAULT_CHANNEL_EVENTS, type NotifySettings, type TelegramPendingView } from '../model.js'
import { TelegramError, type TelegramApi, type TelegramChat, type TelegramMessage, type TelegramPress, type TelegramUpdate } from './api.js'
import { buttonDataOf, clip, closedHtml, escapeHtml, PLACEHOLDER_MOST, postOf, TRY_DATA, type TelegramPost } from './format.js'
import { TelegramPoller } from './poller.js'
import { telegramTexts } from './texts.js'

export const TELEGRAM_KIND = 'telegram'
/** The bot's messages with buttons kept for editing, and the text prompts waiting: the newest. */
const SENT_KEPT = 100
const PROMPTS_KEPT = 20
const PENDING = 'pending'

/** What `notify.secrets` keeps for a Telegram channel: the bot's token, its name, and the one chat it talks to. */
export interface TelegramSecret {
  token: string
  bot: string
  chat: number
}

export function telegramSecretOf(value: unknown): TelegramSecret | null {
  const secret = value as Partial<TelegramSecret> | null | undefined
  if (typeof secret !== 'object' || secret === null || typeof secret.token !== 'string' || typeof secret.chat !== 'number') return null
  return { token: secret.token, bot: typeof secret.bot === 'string' ? secret.bot : '', chat: secret.chat }
}

/** A message of the bot with an action's buttons: edited when the action is done or its question is closed. */
export interface SentAction {
  channel: string
  chat: number
  message: number
  action: string
  kind: 'answer' | 'switch'
  html: string
  at: string
}

/** "Answer in text" pressed: the bot's prompt, which the next message answers. */
export interface TextPrompt {
  channel: string
  chat: number
  message: number
  action: string
}

/** What `notify.telegram` keeps over a restart. */
export interface TelegramStore {
  /** The next update's id by channel: an update handled is not handled again. */
  offsets: Record<string, number>
  sent: SentAction[]
  prompts: TextPrompt[]
}

export const EMPTY_TELEGRAM_STORE: TelegramStore = { offsets: {}, sent: [], prompts: [] }

export interface TelegramDeps {
  settings: () => NotifySettings
  save: (settings: NotifySettings) => void
  secret: (channel: string) => unknown
  setSecret: (channel: string, secret: TelegramSecret) => void
  actions: Pick<NotifyActions, 'perform' | 'answerText' | 'issued' | 'ending'>
  sessions: () => ClassifyInput['sessions']
  /** How a task's question closed (`Notifier.askClosing`); `null` — still open or not known yet. */
  askClosing: (task: string, ask: string) => Closing | null
  language: () => Language
  /** The page's outside address for the links; `null` — none known. */
  origin: () => string | null
  api: (token: string) => TelegramApi
  store: TelegramStore
  persist: (store: TelegramStore) => void
  /** A channel's poll failed (its notice) or works again (`null`): its card's lamp. */
  health: (channel: string, error: NoticeError | null) => void
  changed: () => void
  log: (line: string) => void
  wait?: (ms: number, signal: AbortSignal) => Promise<void>
  now?: () => Date
}

interface Pending {
  token: string
  bot: string
  code: string
  chat: { id: number; name: string } | null
  pressed: boolean
}

const failOf = (error: unknown): NoticeError =>
  fail('notify.telegramFailed', { reason: error instanceof TelegramError ? error.description : error instanceof Error ? error.message : String(error) })

const chatName = (chat: TelegramChat): string =>
  chat.title ?? (chat.username !== undefined ? `@${chat.username}` : [chat.first_name, chat.last_name].filter(Boolean).join(' '))

/**
 * Telegram channels (BTN-2034, `docs/notify.md`): a bot each, polled for updates, talking only to its one chat. A
 * question comes with its options on buttons, "Answer in text" and a link to the page; its message is edited once
 * the question is answered or closed. A new channel is connected in three steps: the token, "Start" in the chat, the
 * test button.
 */
export class TelegramChannels {
  private readonly pollers = new Map<string, { token: string; poller: TelegramPoller }>()
  private readonly failing = new Set<string>()
  private pending: Pending | null = null
  private store: TelegramStore

  constructor(private readonly deps: TelegramDeps) {
    this.store = { offsets: { ...deps.store.offsets }, sent: [...deps.store.sent], prompts: [...deps.store.prompts] }
  }

  private texts() {
    return telegramTexts(this.deps.language())
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date()
  }

  private persist(): void {
    this.store.sent = this.store.sent.slice(-SENT_KEPT)
    this.store.prompts = this.store.prompts.slice(-PROMPTS_KEPT)
    this.deps.persist(this.store)
  }

  kind(): ChannelKind {
    return {
      send: async (channel, value, message) => {
        const secret = telegramSecretOf(value)
        if (secret === null) throw fail('notify.telegramNotLinked', {})
        const api = this.deps.api(secret.token)
        const origin = this.deps.origin()
        let post = postOf(message, origin, this.texts())
        let sent: TelegramMessage
        try {
          sent = await this.post(api, secret.chat, post)
        } catch (error) {
          if (!(error instanceof TelegramError && error.code === 400 && origin !== null)) throw failOf(error)
          // An address Telegram does not take for a link (a tailnet name, a bare IP): the message goes without it.
          post = postOf(message, null, this.texts())
          sent = await this.post(api, secret.chat, post).catch((again: unknown) => Promise.reject(failOf(again)))
        }
        if (message.action === null) return
        const kind = message.action.text ? 'answer' : 'switch'
        this.store.sent.push({ channel: channel.id, chat: secret.chat, message: sent.message_id, action: message.action.id, kind, html: post.html, at: this.now().toISOString() })
        this.persist()
      },
    }
  }

  private post(api: TelegramApi, chat: number, post: TelegramPost): Promise<TelegramMessage> {
    return api.call<TelegramMessage>('sendMessage', {
      chat_id: chat,
      text: post.html,
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
      ...(post.keyboard === null ? {} : { reply_markup: { inline_keyboard: post.keyboard } }),
    })
  }

  /** The pollers follow the channels: one a bot, and the connection's while it is open. */
  sync(): void {
    const wanted = new Map<string, string>()
    for (const channel of this.deps.settings().channels) {
      const secret = channel.kind === TELEGRAM_KIND ? telegramSecretOf(this.deps.secret(channel.id)) : null
      if (secret !== null) wanted.set(channel.id, secret.token)
    }
    if (this.pending !== null) wanted.set(PENDING, this.pending.token)
    for (const [key, { token, poller }] of this.pollers) {
      if (wanted.get(key) === token) continue
      void poller.stop()
      this.pollers.delete(key)
    }
    for (const [key, token] of wanted) {
      if (this.pollers.has(key)) continue
      const poller = new TelegramPoller(this.deps.api(token), key === PENDING ? undefined : this.store.offsets[key], {
        update: (update) => (key === PENDING ? this.pendingUpdate(update) : this.channelUpdate(key, update)),
        offset: (next) => {
          if (key === PENDING) return
          this.store.offsets[key] = next
          this.persist()
        },
        failed: (error) => this.pollFailed(key, error),
        log: this.deps.log,
        wait: this.deps.wait,
      })
      this.pollers.set(key, { token, poller })
      poller.start()
    }
  }

  private pollFailed(key: string, error: unknown): void {
    if (key === PENDING) {
      if (error !== null) this.deps.log(`notify: the Telegram bot being connected is not polled: ${failOf(error).message}`)
      return
    }
    if (error === null) {
      if (this.failing.delete(key)) this.deps.health(key, null)
      return
    }
    if (!this.failing.has(key)) this.deps.log(`notify: Telegram channel ${key} is not polled: ${failOf(error).message}`)
    this.failing.add(key)
    this.deps.health(key, failOf(error))
  }

  /** Step 1 of connecting: the token is checked, a poll for "Start" begins. */
  async start(value: string): Promise<void> {
    const token = value.trim()
    if (!/^\d+:[\w-]{20,}$/.test(token)) throw fail('notify.telegramToken', {})
    const taken = this.deps.settings().channels.some((channel) => channel.kind === TELEGRAM_KIND && telegramSecretOf(this.deps.secret(channel.id))?.token === token)
    if (taken) throw fail('notify.telegramTaken', {})
    let me: { username?: string }
    try {
      me = await this.deps.api(token).call<{ username?: string }>('getMe', {})
    } catch (error) {
      if (error instanceof TelegramError && (error.code === 401 || error.code === 404)) throw fail('notify.telegramToken', {})
      throw failOf(error)
    }
    this.pending = { token, bot: me.username ?? '', code: randomBytes(6).toString('base64url'), chat: null, pressed: false }
    this.restartPending()
    this.deps.changed()
  }

  /** "Connect": the channel is made with the chat that pressed "Start". */
  connect(): void {
    const pending = this.pending
    if (pending?.chat == null) throw fail('notify.telegramNoChat', {})
    const id = randomUUID()
    const offset = this.pollers.get(PENDING)?.poller.offset
    if (offset !== undefined) this.store.offsets[id] = offset
    this.persist()
    this.pending = null
    this.deps.setSecret(id, { token: pending.token, bot: pending.bot, chat: pending.chat.id })
    const settings = this.deps.settings()
    const address = pending.bot === '' ? '' : `@${pending.bot}`
    this.deps.save({ ...settings, channels: [...settings.channels, { id, kind: TELEGRAM_KIND, name: 'Telegram', address, events: [...DEFAULT_CHANNEL_EVENTS] }] })
    this.sync()
    this.deps.changed()
  }

  /** The connection's dialog closed without "Connect". */
  cancel(): void {
    if (this.pending === null) return
    this.pending = null
    this.sync()
    this.deps.changed()
  }

  private restartPending(): void {
    const entry = this.pollers.get(PENDING)
    if (entry !== undefined) void entry.poller.stop()
    this.pollers.delete(PENDING)
    this.sync()
  }

  /** A channel removed: its poll, offset and kept messages go. */
  forget(channel: string): void {
    delete this.store.offsets[channel]
    this.store.sent = this.store.sent.filter((each) => each.channel !== channel)
    this.store.prompts = this.store.prompts.filter((each) => each.channel !== channel)
    this.failing.delete(channel)
    this.persist()
    this.sync()
  }

  view(): TelegramPendingView | null {
    const pending = this.pending
    if (pending === null) return null
    return { bot: pending.bot, link: `https://t.me/${pending.bot}?start=${pending.code}`, chat: pending.chat?.name ?? null, pressed: pending.pressed }
  }

  async stop(): Promise<void> {
    await Promise.all([...this.pollers.values()].map((entry) => entry.poller.stop()))
    this.pollers.clear()
  }

  /**
   * The state was built anew, after the notifier's review: a message whose event closed gets why in place of its
   * buttons, in the words a Web Push gets (`closingText`, BTN-2073) — a question answered or its session gone (the
   * notifier's `askClosing`), an action done elsewhere or made moot (`ending`), a day old. Also at the start, for the
   * presses lost while the hub was down longer than Telegram keeps them.
   */
  review(): void {
    if (this.store.sent.length === 0) return
    const language = this.deps.language()
    for (const record of [...this.store.sent]) {
      const action = this.deps.actions.issued(record.action)
      const closing = action === undefined ? this.deps.actions.ending(record.action) : action.kind === 'answer' ? this.deps.askClosing(action.task, action.ask) : null
      if (closing !== null) void this.close(record.action, closingText(closing, language))
    }
  }

  /** Takes the action's message out of the kept ones and edits it: the closing line, no buttons. */
  private async close(action: string, line: string): Promise<void> {
    const record = this.store.sent.find((each) => each.action === action)
    if (record === undefined) return
    this.store.sent = this.store.sent.filter((each) => each !== record)
    this.persist()
    const secret = telegramSecretOf(this.deps.secret(record.channel))
    if (secret === null) return
    await this.deps
      .api(secret.token)
      .call('editMessageText', { chat_id: record.chat, message_id: record.message, text: closedHtml(record.html, line), parse_mode: 'HTML', link_preview_options: { is_disabled: true }, reply_markup: { inline_keyboard: [] } })
      .catch((error: unknown) => this.deps.log(`notify: a Telegram message was not edited: ${failOf(error).message}`))
  }

  private async pendingUpdate(update: TelegramUpdate): Promise<void> {
    const pending = this.pending
    if (pending === null) return
    const api = this.deps.api(pending.token)
    const texts = this.texts()
    const { message, callback_query: press } = update
    if (message !== undefined && pending.chat === null && message.text?.trim() === `/start ${pending.code}`) {
      pending.chat = { id: message.chat.id, name: chatName(message.chat) }
      this.deps.changed()
      await api.call('sendMessage', { chat_id: message.chat.id, text: texts.linked, reply_markup: { inline_keyboard: [[{ text: texts.tryButton, callback_data: TRY_DATA }]] } })
      return
    }
    if (press?.data !== TRY_DATA || pending.chat === null || press.message?.chat.id !== pending.chat.id) return
    pending.pressed = true
    this.deps.changed()
    await api.call('answerCallbackQuery', { callback_query_id: press.id, text: texts.buttonsWork })
    await api.call('editMessageText', { chat_id: pending.chat.id, message_id: press.message.message_id, text: `${texts.linked}\n\n${texts.buttonsWork}`, reply_markup: { inline_keyboard: [] } })
  }

  /** The bot answers its own chat alone: anything from another is left unanswered. */
  private async channelUpdate(id: string, update: TelegramUpdate): Promise<void> {
    const channel = this.deps.settings().channels.find((each) => each.id === id)
    const secret = telegramSecretOf(this.deps.secret(id))
    if (channel === undefined || secret === null) return
    const api = this.deps.api(secret.token)
    const { message, callback_query: press } = update
    if (press !== undefined) {
      if (press.message?.chat.id === secret.chat) await this.press(channel.id, channel.name, secret.chat, api, press)
      return
    }
    if (message?.chat.id === secret.chat && typeof message.text === 'string' && !message.text.startsWith('/start')) await this.reply(channel.id, channel.name, secret.chat, api, message)
  }

  private async press(channel: string, via: string, chat: number, api: TelegramApi, press: TelegramPress): Promise<void> {
    const texts = this.texts()
    const say = (text?: string) => api.call('answerCallbackQuery', { callback_query_id: press.id, ...(text === undefined ? {} : { text: clip(text, 200) }) })
    const data = buttonDataOf(press.data)
    if (data === null) return void (await say())
    if (data.kind === 'try') return void (await say(texts.buttonsWork))
    const action = this.deps.actions.issued(data.id)
    if (data.kind === 'text') {
      if (action?.kind !== 'answer' || !askOpen(action, this.deps.sessions())) {
        const line = action === undefined ? (this.endedWhy(data.id) ?? texts.unknown) : texts.closed
        await say(line)
        return this.close(data.id, line)
      }
      await say()
      const title = texts.promptTitle(action.task)
      const prompt = await api.call<TelegramMessage>('sendMessage', {
        chat_id: chat,
        text: `<b>${escapeHtml(title)}</b>\n${escapeHtml(texts.prompt)}`,
        parse_mode: 'HTML',
        reply_markup: { force_reply: true, input_field_placeholder: clip(title, PLACEHOLDER_MOST) },
      })
      this.store.prompts = [...this.store.prompts.filter((each) => each.action !== data.id), { channel, chat, message: prompt.message_id, action: data.id }]
      this.persist()
      return
    }
    const outcome = await this.deps.actions.perform(data.id, data.choice, via).catch((error: unknown): 'failed' => {
      this.deps.log(`notify: the action from Telegram failed: ${failOf(error).message}`)
      return 'failed'
    })
    const label = action === undefined ? '' : action.kind === 'answer' ? (action.options[Number(data.choice)] ?? '') : action.name
    const line = outcome === 'done' ? (action?.kind === 'switch' ? `✓ ${closingText({ how: 'switched', name: label }, this.deps.language())}` : texts.answered(label)) : this.missed(outcome, action?.kind, data.id)
    await say(line)
    this.store.prompts = this.store.prompts.filter((each) => each.action !== data.id)
    await this.close(data.id, line)
  }

  /** What a press that did nothing says: an action too late says why it is no more where that is known (`ending`). */
  private missed(outcome: Exclude<ActionOutcome, 'done'> | 'failed', kind: 'answer' | 'switch' | undefined, id: string): string {
    const texts = this.texts()
    if (outcome === 'failed') return texts.failed
    const known = this.endedWhy(id)
    if (known !== null) return known
    if (outcome === 'unknown') return texts.unknown
    return kind === 'switch' ? closingText(STALE, this.deps.language()) : texts.closed
  }

  /** Why the action of `id` is no more, when it is known rather than just stale. */
  private endedWhy(id: string): string | null {
    const ending = this.deps.actions.ending(id)
    return ending === null || ending.how === 'stale' ? null : closingText(ending, this.deps.language())
  }

  /**
   * A text message: the answer to the prompt it replies to, to the question message it replies to, or — not a reply —
   * to the last prompt. Anything else is left alone.
   */
  private async reply(channel: string, via: string, chat: number, api: TelegramApi, message: TelegramMessage): Promise<void> {
    const texts = this.texts()
    const replyTo = message.reply_to_message?.message_id
    const prompts = this.store.prompts.filter((each) => each.channel === channel && each.chat === chat)
    const asked =
      replyTo === undefined
        ? prompts.at(-1)?.action
        : (prompts.find((each) => each.message === replyTo)?.action ?? this.store.sent.find((each) => each.channel === channel && each.message === replyTo && each.kind === 'answer')?.action)
    if (asked === undefined) return
    this.store.prompts = this.store.prompts.filter((each) => each.action !== asked)
    this.persist()
    const action = this.deps.actions.issued(asked)
    const outcome = await this.deps.actions.answerText(asked, message.text ?? '', via).catch((error: unknown): 'failed' => {
      this.deps.log(`notify: the text answer from Telegram failed: ${failOf(error).message}`)
      return 'failed'
    })
    const done = outcome === 'done' && action?.kind === 'answer'
    const line = done ? texts.answeredText : this.missed(outcome === 'done' ? 'unknown' : outcome, 'answer', asked)
    await api.call('sendMessage', { chat_id: chat, text: done ? texts.sent(action.task) : line, reply_parameters: { message_id: message.message_id } })
    await this.close(asked, line)
  }
}
