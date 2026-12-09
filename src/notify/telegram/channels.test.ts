import { afterEach, describe, expect, it } from 'vitest'
import type { NotifyAction } from '../classify.js'
import { askClosing, STALE, type Closing } from '../closing.js'
import { DEFAULT_NOTIFY, type NotifySettings } from '../model.js'
import type { NotifyMessage } from '../texts.js'
import { FakeTelegram, settle } from './api.fixture.js'
import { TelegramError } from './api.js'
import { EMPTY_TELEGRAM_STORE, TelegramChannels, type TelegramStore } from './channels.js'

const TOKEN = '123456:AAbbCCddEEffGGhhIIjjKKll'
const CHAT = 42
const answer: NotifyAction = { kind: 'answer', project: 'p1', task: 'SHOP-142', sessionId: 's1', ask: 'tool-1', question: 'Which way?', options: ['Left', 'Right', 'Wait'] }
const message = (id: string): NotifyMessage => ({
  title: 'shop-app · SHOP-142',
  body: 'Сессия ждёт ответа: Which way?',
  path: '/p/p1#SHOP-142',
  urgent: true,
  action: { id, choices: ['Left', 'Right', 'Wait'].map((label, index) => ({ id: String(index), label })), text: true },
  source: { event: 'ask', project: { id: 'p1', name: 'shop-app' }, task: 'SHOP-142' },
})
const swap: NotifyAction = { kind: 'switch', account: 'work', name: 'Claude Work', from: 'home', spent: 'home' }
const switchMessage = (id: string): NotifyMessage => ({
  title: 'shop-app',
  body: 'Лимит исчерпан, есть другой аккаунт',
  path: '/',
  urgent: false,
  action: { id, choices: [{ id: 'switch', label: 'Переключить на Claude Work' }], text: false },
  source: { event: 'limitSwitch', project: { id: 'p1', name: 'shop-app' }, task: null },
})

const live: TelegramChannels[] = []
afterEach(async () => {
  await Promise.all(live.splice(0).map((each) => each.stop()))
})

function setup(options: { linked?: boolean; store?: TelegramStore } = {}) {
  const api = new FakeTelegram()
  let settings: NotifySettings = { ...DEFAULT_NOTIFY, channels: [] }
  const secrets: Record<string, unknown> = {}
  if (options.linked !== false) {
    settings = { ...settings, channels: [{ id: 'c1', kind: 'telegram', name: 'Telegram', address: '@example_keel_bot', events: ['ask'] }] }
    secrets.c1 = { token: TOKEN, bot: 'example_keel_bot', chat: CHAT }
  }
  const actions = new Map<string, NotifyAction>([['act1', answer], ['sw1', swap]])
  const endings = new Map<string, Closing>()
  const performed: string[] = []
  const texts: string[] = []
  let sessions = [{ task: 'SHOP-142', sessionId: 's1', asking: true, ask: { id: 'tool-1', questions: [] } }] as unknown[]
  const stores: TelegramStore[] = []
  const health: (string | null)[] = []
  const channels = new TelegramChannels({
    settings: () => settings,
    save: (next) => void (settings = next),
    secret: (channel) => secrets[channel],
    setSecret: (channel, secret) => void (secrets[channel] = secret),
    actions: {
      issued: (id) => actions.get(id),
      perform: async (id, choice) => {
        performed.push(`${id}:${choice}`)
        return actions.delete(id) ? 'done' : 'unknown'
      },
      answerText: async (id, text) => {
        texts.push(text)
        return actions.delete(id) ? 'done' : 'unknown'
      },
      ending: (id) => (actions.has(id) ? null : (endings.get(id) ?? STALE)),
    },
    sessions: () => sessions as never,
    askClosing: (task, ask) => askClosing(task, ask, sessions as never, [], { sessions: new Set(['SHOP-142']), chats: new Set() }),
    language: () => 'ru',
    origin: () => 'https://keel.example.com',
    api: () => api,
    store: options.store ?? EMPTY_TELEGRAM_STORE,
    persist: (store) => void stores.push(structuredClone(store)),
    health: (_, error) => void health.push(error === null ? null : error.notice.code),
    changed: () => undefined,
    log: () => undefined,
    wait: async () => undefined,
  })
  live.push(channels)
  return {
    api, channels, actions, endings, performed, texts, stores, health, secrets,
    settings: () => settings,
    answered: () => (sessions = [{ task: 'SHOP-142', sessionId: 's1', asking: false, ask: null }]),
    ended: () => (sessions = []),
  }
}

const press = (data: string, messageId = 100, chat = CHAT) => ({ update_id: 1, callback_query: { id: 'q1', data, message: { message_id: messageId, chat: { id: chat } } } })
const text = (body: string, replyTo?: number, chat = CHAT) => ({
  update_id: 2,
  message: { message_id: 500, chat: { id: chat, type: 'private' }, text: body, ...(replyTo === undefined ? {} : { reply_to_message: { message_id: replyTo } }) },
})

describe('TelegramChannels', () => {
  it('sends a question and answers it by the number pressed: the message loses its buttons', async () => {
    const { api, channels, performed } = setup()
    await channels.kind().send({ id: 'c1', kind: 'telegram', name: 'Telegram', address: '', events: [] }, { token: TOKEN, bot: 'b', chat: CHAT }, message('act1'))
    expect(api.sent('sendMessage')[0]).toMatchObject({ chat_id: CHAT, parse_mode: 'HTML' })
    channels.sync()
    api.push(press('a:act1:2'))
    await settle()
    expect(performed).toEqual(['act1:2'])
    expect(api.sent('answerCallbackQuery')).toEqual([{ callback_query_id: 'q1', text: '✓ Ответ: Wait' }])
    const edit = api.sent('editMessageText')[0]!
    expect(edit).toMatchObject({ chat_id: CHAT, message_id: 100, reply_markup: { inline_keyboard: [] } })
    expect(edit.text).toMatch(/<i>✓ Ответ: Wait<\/i>$/)
  })

  it('answers in text: a prompt with ForceReply, the next message goes as it is, the bot confirms', async () => {
    const { api, channels, texts } = setup()
    await channels.kind().send({ id: 'c1', kind: 'telegram', name: 'Telegram', address: '', events: [] }, { token: TOKEN, bot: 'b', chat: CHAT }, message('act1'))
    channels.sync()
    api.push(press('t:act1'))
    await settle()
    const prompt = api.sent('sendMessage')[1]!
    expect(prompt.reply_markup).toEqual({ force_reply: true, input_field_placeholder: 'Ответ для SHOP-142' })
    api.push(text('Вариант 3, но индекс тоже CONCURRENTLY'))
    await settle()
    expect(texts).toEqual(['Вариант 3, но индекс тоже CONCURRENTLY'])
    expect(api.sent('sendMessage')[2]).toMatchObject({ chat_id: CHAT, text: '✓ Отправлено в SHOP-142.' })
    expect(api.sent('editMessageText')[0]!.text).toMatch(/✓ Ответ текстом отправлен<\/i>$/)
  })

  it('takes a reply to the question message itself as a text answer, and leaves a plain message alone', async () => {
    const { api, channels, texts } = setup()
    await channels.kind().send({ id: 'c1', kind: 'telegram', name: 'Telegram', address: '', events: [] }, { token: TOKEN, bot: 'b', chat: CHAT }, message('act1'))
    channels.sync()
    api.push(text('hello'))
    await settle()
    expect(texts).toEqual([])
    api.push(text('Left, carefully', 100))
    await settle()
    expect(texts).toEqual(['Left, carefully'])
  })

  it('answers nobody but its own chat', async () => {
    const { api, channels, performed, texts } = setup()
    channels.sync()
    api.push(press('a:act1:0', 100, 7), text('hi', undefined, 7))
    await settle()
    expect(performed).toEqual([])
    expect(texts).toEqual([])
    expect(api.calls).toEqual([])
  })

  it('a question answered on the page: its message says so and loses its buttons, once', async () => {
    const { api, channels, answered } = setup()
    await channels.kind().send({ id: 'c1', kind: 'telegram', name: 'Telegram', address: '', events: [] }, { token: TOKEN, bot: 'b', chat: CHAT }, message('act1'))
    channels.review()
    expect(api.sent('editMessageText')).toEqual([])
    answered()
    channels.review()
    channels.review()
    await settle()
    expect(api.sent('editMessageText')).toHaveLength(1)
    expect(api.sent('editMessageText')[0]!.text).toMatch(/<i>Отвечено<\/i>$/)
  })

  it('a question whose session ended without an answer: "Session ended"', async () => {
    const { api, channels, ended } = setup()
    await channels.kind().send({ id: 'c1', kind: 'telegram', name: 'Telegram', address: '', events: [] }, { token: TOKEN, bot: 'b', chat: CHAT }, message('act1'))
    channels.review()
    await settle()
    expect(api.sent('editMessageText')).toEqual([])
    ended()
    channels.review()
    await settle()
    expect(api.sent('editMessageText')[0]!.text).toMatch(/<i>Сессия завершена<\/i>$/)
  })

  it('a switch pressed in Telegram says whom it switched to, in the words a Web Push gets', async () => {
    const { api, channels, performed } = setup()
    await channels.kind().send({ id: 'c1', kind: 'telegram', name: 'Telegram', address: '', events: [] }, { token: TOKEN, bot: 'b', chat: CHAT }, switchMessage('sw1'))
    channels.sync()
    api.push(press('a:sw1:switch'))
    await settle()
    expect(performed).toEqual(['sw1:switch'])
    expect(api.sent('answerCallbackQuery')).toEqual([{ callback_query_id: 'q1', text: '✓ Переключено на Claude Work' }])
    expect(api.sent('editMessageText')[0]!.text).toMatch(/<i>✓ Переключено на Claude Work<\/i>$/)
  })

  it('a switch made moot another way loses its button with why: switched elsewhere, the limit reset', async () => {
    const { api, channels, actions, endings } = setup()
    await channels.kind().send({ id: 'c1', kind: 'telegram', name: 'Telegram', address: '', events: [] }, { token: TOKEN, bot: 'b', chat: CHAT }, switchMessage('sw1'))
    await channels.kind().send({ id: 'c1', kind: 'telegram', name: 'Telegram', address: '', events: [] }, { token: TOKEN, bot: 'b', chat: CHAT }, switchMessage('sw2'))
    actions.delete('sw1')
    endings.set('sw1', { how: 'switched', name: 'Claude Spare' })
    endings.set('sw2', { how: 'reset' })
    channels.review()
    await settle()
    const edits = api.sent('editMessageText')
    expect(edits).toHaveLength(2)
    expect(edits[0]!.text).toMatch(/<i>Переключено на Claude Spare<\/i>$/)
    expect(edits[1]!.text).toMatch(/<i>Лимит сбросился<\/i>$/)
    expect(edits[0]!.reply_markup).toEqual({ inline_keyboard: [] })
  })

  it('a late press of a switch made moot says why, not "out of date"', async () => {
    const { api, channels, actions, endings } = setup()
    await channels.kind().send({ id: 'c1', kind: 'telegram', name: 'Telegram', address: '', events: [] }, { token: TOKEN, bot: 'b', chat: CHAT }, switchMessage('sw1'))
    channels.sync()
    actions.delete('sw1')
    endings.set('sw1', { how: 'reset' })
    api.push(press('a:sw1:switch'))
    await settle()
    expect(api.sent('answerCallbackQuery')).toEqual([{ callback_query_id: 'q1', text: 'Лимит сбросился' }])
  })

  it('at the start closes a kept message whose action is gone as no longer current, and an old press says the button is out of date', async () => {
    const store: TelegramStore = { offsets: { c1: 9 }, sent: [{ channel: 'c1', chat: CHAT, message: 77, action: 'gone', kind: 'answer', html: '<b>Q</b>', at: '2026-12-07T10:00:00Z' }], prompts: [] }
    const { api, channels } = setup({ store })
    channels.sync()
    channels.review()
    await settle()
    expect(api.offsets[0]).toBe(9)
    expect(api.sent('editMessageText')[0]).toMatchObject({ message_id: 77, text: '<b>Q</b>\n\n<i>Уже не актуально</i>' })
    api.push(press('t:gone', 77))
    await settle()
    expect(api.sent('answerCallbackQuery')).toEqual([{ callback_query_id: 'q1', text: 'Кнопка устарела: открой страницу Even Keel' }])
  })

  it('sends again without the page link when Telegram refuses the address', async () => {
    const { api, channels } = setup()
    api.refuse = (call) => (call.method === 'sendMessage' && JSON.stringify(call.params).includes('keel.example.com') ? new TelegramError(400, 'Bad Request: BUTTON_URL_INVALID') : null)
    await channels.kind().send({ id: 'c1', kind: 'telegram', name: 'Telegram', address: '', events: [] }, { token: TOKEN, bot: 'b', chat: CHAT }, message('act1'))
    expect(api.sent('sendMessage')).toHaveLength(2)
    expect(JSON.stringify(api.sent('sendMessage')[1])).not.toContain('keel.example.com')
  })

  it('connects in three steps: the token, "Start" with the code, the test button; then makes the channel', async () => {
    const { api, channels, settings, secrets } = setup({ linked: false })
    await expect(channels.start('not a token')).rejects.toThrow()
    await channels.start(` ${TOKEN} `)
    const pending = channels.view()!
    expect(pending).toMatchObject({ bot: 'example_keel_bot', chat: null, pressed: false })
    const code = pending.link.replace('https://t.me/example_keel_bot?start=', '')
    expect(code).toMatch(/^[\w-]{8}$/)
    expect(() => channels.connect()).toThrow()
    api.push({ update_id: 5, message: { message_id: 1, chat: { id: 7, type: 'private' }, text: '/start wrong' } })
    api.push({ update_id: 6, message: { message_id: 2, chat: { id: CHAT, type: 'private', first_name: 'John', last_name: 'Doe' }, text: `/start ${code}` } })
    await settle()
    expect(channels.view()).toMatchObject({ chat: 'John Doe', pressed: false })
    expect(api.sent('sendMessage')).toHaveLength(1)
    api.push(press('k', 101))
    await settle()
    expect(channels.view()!.pressed).toBe(true)
    channels.connect()
    expect(channels.view()).toBeNull()
    const made = settings().channels[0]!
    expect(made).toMatchObject({ kind: 'telegram', name: 'Telegram', address: '@example_keel_bot' })
    expect(secrets[made.id]).toEqual({ token: TOKEN, bot: 'example_keel_bot', chat: CHAT })
    await expect(channels.start(TOKEN)).rejects.toThrow(/already/)
  })

  it('a token Telegram does not know is refused', async () => {
    const { api, channels } = setup({ linked: false })
    api.refuse = () => new TelegramError(401, 'Unauthorized')
    await expect(channels.start(TOKEN)).rejects.toMatchObject({ notice: { code: 'notify.telegramToken' } })
    expect(channels.view()).toBeNull()
  })

  it('lights the lamp when the poll fails and puts it out when it works again', async () => {
    const { api, channels, health } = setup()
    api.failures.push(new TelegramError(401, 'Unauthorized'), new TelegramError(401, 'Unauthorized'))
    api.push({ update_id: 3 })
    channels.sync()
    await settle()
    expect(health).toEqual(['notify.telegramFailed', 'notify.telegramFailed', null])
  })
})
