import { describe, expect, it } from 'vitest'
import { NoticeError } from '../../notice/notice.js'
import { eventTag } from '../closing.js'
import type { NotifyChannel } from '../model.js'
import type { NotifyMessage } from '../texts.js'
import { newVapidKeys } from './crypto.js'
import type { PushDevice, PushSecret } from './devices.js'
import { pushPayload, webPushKind } from './kind.js'
import { TestReceiver } from './receiver.fixture.js'

const channel: NotifyChannel = { id: 'c1', kind: 'webpush', name: 'Браузер и телефон', address: '', events: ['ask'] }
const message = (fields: Partial<NotifyMessage> = {}): NotifyMessage => ({ title: 'shop-app · SHOP-142', body: 'Ждёт ответа', path: '/p/x#SHOP-142', action: null, urgent: true, source: { event: 'ask', project: { id: 'x', name: 'shop-app' }, task: 'SHOP-142' }, ...fields })

function device(id: string, receiver: TestReceiver): PushDevice {
  return { id, browser: 'Chrome', system: 'Android', at: '2026-12-08T10:00:00.000Z', endpoint: `https://push.example.com/${id}`, ...receiver.keys() }
}

function setup(answer: (url: string) => number | Error) {
  const posts: { url: string; headers: Record<string, string>; body: Buffer }[] = []
  const dropped: string[][] = []
  const toApp: string[] = []
  const kind = webPushKind({
    language: () => 'ru',
    dropDevices: (_, ids) => dropped.push(ids),
    toApp: (id, payload) => toApp.push(`${id}: ${payload.title}`),
    now: () => new Date('2026-12-08T10:00:00Z'),
    fetch: async (url, init) => {
      posts.push({ url: String(url), headers: init!.headers as Record<string, string>, body: Buffer.from(init!.body as Uint8Array) })
      const status = answer(String(url))
      if (status instanceof Error) throw status
      return new Response(null, { status })
    },
  })
  return { kind, posts, dropped, toApp }
}

const now = new Date('2026-12-08T10:00:00Z')
const stamp = { key: 'ask|x|SHOP-142|q1', at: '2026-12-08T09:44:00.000Z' }

describe('pushPayload', () => {
  it('gives a question with two options their buttons, with more — one "Open the chat"', () => {
    const two = message({ action: { id: 'a1', choices: [{ id: '0', label: 'Да' }, { id: '1', label: 'Нет' }], text: true } })
    expect(pushPayload(two, channel, 'ru', now)).toEqual({
      title: 'shop-app · SHOP-142',
      body: 'Ждёт ответа',
      path: '/p/x#SHOP-142',
      urgent: true,
      buttons: [{ action: '0', title: 'Да' }, { action: '1', title: 'Нет' }],
      act: { id: 'a1', via: 'Браузер и телефон' },
      tag: null,
      at: '2026-12-08T10:00:00.000Z',
      silent: false,
    })
    const three = message({ action: { id: 'a1', choices: ['1', '2', '3'].map((id) => ({ id, label: id })), text: true } })
    expect(pushPayload(three, channel, 'ru', now)).toMatchObject({ buttons: [{ action: 'open', title: 'Открыть чат' }], act: null })
    expect(pushPayload(message(), channel, 'ru', now)).toMatchObject({ buttons: [], act: null })
  })

  it('cuts a long text: the system shows a couple of lines anyway', () => {
    expect(pushPayload(message({ body: 'я'.repeat(5000) }), channel, 'ru', now).body.length).toBeLessThanOrEqual(600)
  })

  it('gives an event its time and its tag: a repeat replaces the notification, a late one says how old it is', () => {
    expect(pushPayload(message({ stamp }), channel, 'ru', now)).toMatchObject({ tag: eventTag(stamp.key), at: stamp.at, silent: false })
  })
})

describe('webPushKind', () => {
  it('hands a desktop app its push plain, with nothing posted, and counts it as delivered', async () => {
    const { kind, posts, toApp } = setup(() => 500)
    const app: PushDevice = { id: 'app1', browser: 'Even Keel app', system: 'Windows', at: '2026-12-08T10:00:00.000Z', endpoint: 'app:0b7f6a52-7a3e-4d5c-9a41-2f1f3f0f9a11', p256dh: '', auth: '' }
    await kind.send(channel, { vapid: newVapidKeys(), devices: [app] }, message())
    expect(toApp).toEqual(['app1: shop-app · SHOP-142'])
    expect(posts).toEqual([])
  })

  it('posts the message encrypted to every browser, signed, urgent ones as high', async () => {
    const a = new TestReceiver()
    const b = new TestReceiver()
    const { kind, posts } = setup(() => 201)
    const secret: PushSecret = { vapid: newVapidKeys(), devices: [device('a', a), device('b', b)] }
    await kind.send(channel, secret, message())
    expect(posts.map((each) => each.url)).toEqual(['https://push.example.com/a', 'https://push.example.com/b'])
    expect(posts[0]!.headers).toMatchObject({ 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: '86400', urgency: 'high' })
    expect(posts[0]!.headers.authorization).toMatch(new RegExp(`^vapid t=.+, k=${secret.vapid.publicKey}$`))
    expect(JSON.parse(a.decrypt(posts[0]!.body))).toMatchObject({ title: 'shop-app · SHOP-142', path: '/p/x#SHOP-142' })
    expect(JSON.parse(b.decrypt(posts[1]!.body))).toMatchObject({ body: 'Ждёт ответа' })
  })

  it('drops the browsers the push service gave up and is delivered by the rest', async () => {
    const { kind, dropped } = setup((url) => (url.endsWith('/a') ? 410 : 201))
    await kind.send(channel, { vapid: newVapidKeys(), devices: [device('a', new TestReceiver()), device('b', new TestReceiver())] }, message({ urgent: false }))
    expect(dropped).toEqual([['a']])
  })

  it('fails when no browser took it, saying why', async () => {
    const { kind } = setup((url) => (url.endsWith('/a') ? 403 : new Error('connect ECONNREFUSED')))
    const failure = kind.send(channel, { vapid: newVapidKeys(), devices: [device('a', new TestReceiver()), device('b', new TestReceiver())] }, message())
    await expect(failure).rejects.toBeInstanceOf(NoticeError)
    await expect(failure).rejects.toMatchObject({ notice: { code: 'notify.pushFailed', params: { reason: 'HTTP 403' } } })
  })

  it('names an event\'s push by its tag as the topic, so a push not delivered yet is replaced by the next', async () => {
    const { kind, posts } = setup(() => 201)
    await kind.send(channel, { vapid: newVapidKeys(), devices: [device('a', new TestReceiver())] }, message({ stamp }))
    expect(posts[0]!.headers.topic).toBe(eventTag(stamp.key))
    await kind.send(channel, { vapid: newVapidKeys(), devices: [device('a', new TestReceiver())] }, message())
    expect(posts[1]!.headers.topic).toBeUndefined()
  })

  it('replaces a closed event\'s notification: the same tag and title, the closing word, no buttons, silent', async () => {
    const a = new TestReceiver()
    const { kind, posts } = setup(() => 201)
    await kind.close!(channel, { vapid: newVapidKeys(), devices: [device('a', a)] }, { key: stamp.key, title: 'shop-app · SHOP-142', body: 'Отвечено', path: '/p/x#SHOP-142' })
    expect(posts[0]!.headers).toMatchObject({ topic: eventTag(stamp.key), urgency: 'normal' })
    expect(JSON.parse(a.decrypt(posts[0]!.body))).toEqual({
      title: 'shop-app · SHOP-142',
      body: 'Отвечено',
      path: '/p/x#SHOP-142',
      urgent: false,
      buttons: [],
      act: null,
      tag: eventTag(stamp.key),
      at: '2026-12-08T10:00:00.000Z',
      silent: true,
    })
  })

  it('sends no replacement to a browser whose notification was swiped away or tapped, and none at all when every one was', async () => {
    const a = new TestReceiver()
    const b = new TestReceiver()
    const { kind, posts } = setup(() => 201)
    const secret = { vapid: newVapidKeys(), devices: [device('a', a), device('b', b)] }
    const closed = { key: stamp.key, title: 'shop-app · SHOP-142', body: 'Отвечено', path: '/p/x#SHOP-142' }
    await kind.close!(channel, secret, { ...closed, dismissed: ['a'] })
    expect(posts.map((each) => each.url)).toEqual(['https://push.example.com/b'])
    await kind.close!(channel, secret, { ...closed, dismissed: ['a', 'b'] })
    expect(posts).toHaveLength(1)
  })

  it('fails with no browser turned on, also when the last one was dropped', async () => {
    const { kind } = setup(() => 404)
    await expect(kind.send(channel, undefined, message())).rejects.toMatchObject({ notice: { code: 'notify.pushNoDevices' } })
    await expect(kind.send(channel, { vapid: newVapidKeys(), devices: [device('a', new TestReceiver())] }, message())).rejects.toMatchObject({ notice: { code: 'notify.pushNoDevices' } })
  })
})
