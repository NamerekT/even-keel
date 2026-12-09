import { describe, expect, it } from 'vitest'
import { DEFAULT_CHANNEL_EVENTS, DEFAULT_NOTIFY, type NotifySettings } from '../model.js'
import { eventTag } from '../closing.js'
import type { NotifyMessage } from '../texts.js'
import { addOneway, answerReason, onewayKinds } from './kind.js'

type Answer = Response | Error

function setup(answer: () => Answer, origin: string | null = 'https://keel.example.com/') {
  const posts: { url: string; body: string; method?: string; authorization?: string }[] = []
  const fetch = (async (url: string | URL, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>
    posts.push({ url: String(url), body: String(init?.body), ...(init?.method === 'POST' ? {} : { method: init?.method }), ...(headers.authorization === undefined ? {} : { authorization: headers.authorization }) })
    const next = answer()
    if (next instanceof Error) throw next
    return next
  }) as typeof globalThis.fetch
  return { posts, deps: { language: () => 'en' as const, origin: () => origin, fetch, now: () => new Date('2026-12-08T10:00:00Z') } }
}

const message: NotifyMessage = { title: 'Even Keel', body: 'The queue is empty', path: '/p/p1', action: null, urgent: false, source: { event: 'queueEmpty', project: { id: 'p1', name: 'shop-app' }, task: null } }
const reasonOf = async (run: Promise<unknown>) =>
  run.then(
    () => 'sent',
    (error: { notice: { code: string; params: { reason?: string } } }) => `${error.notice.code}: ${error.notice.params.reason ?? ''}`,
  )

describe('one-way kinds', () => {
  it('joins the page\'s address and the message\'s path into the link', async () => {
    const { posts, deps } = setup(() => new Response('{}'))
    await onewayKinds(deps).webhook.send({ id: 'c1', kind: 'webhook', name: 'Webhook', address: '', events: [] }, { url: 'http://ha.example.com/hook' }, message)
    expect(posts).toHaveLength(1)
    expect(JSON.parse(posts[0]!.body)).toMatchObject({ event: 'queueEmpty', url: 'https://keel.example.com/p/p1', at: '2026-12-08T10:00:00.000Z' })
  })

  it('says why a channel refused, without its address', async () => {
    const { deps } = setup(() => new Response(JSON.stringify({ code: 10015, message: 'Unknown Webhook' }), { status: 404 }))
    const send = onewayKinds(deps).discord.send({ id: 'c1', kind: 'discord', name: 'Discord', address: '', events: [] }, { url: 'https://discord.com/api/webhooks/1/secret' }, message)
    expect(await reasonOf(send)).toBe('notify.hookFailed: HTTP 404: Unknown Webhook')
  })

  it('names a network error by its cause\'s code', async () => {
    const { deps } = setup(() => new TypeError('fetch failed', { cause: Object.assign(new Error('getaddrinfo ENOTFOUND ha.example.com'), { code: 'ENOTFOUND' }) }))
    const send = onewayKinds(deps).webhook.send({ id: 'c1', kind: 'webhook', name: 'Webhook', address: '', events: [] }, { url: 'http://ha.example.com/hook/secret' }, message)
    expect(await reasonOf(send)).toBe('notify.hookFailed: ENOTFOUND')
  })

  it('clears a closed event\'s ntfy notification on the same topic with the same token; only ntfy has it', async () => {
    const { posts, deps } = setup(() => new Response('{}'))
    const kinds = onewayKinds(deps)
    const closed = { key: 'ask|p1|SHOP-142|q1', title: 'shop-app · SHOP-142', body: 'Answered', path: '/p/p1#SHOP-142' }
    await kinds.ntfy.close!({ id: 'c1', kind: 'ntfy', name: 'ntfy', address: '', events: [] }, { server: 'https://ntfy.example.com', topic: 'ek-alerts', token: 'tk_1' }, closed)
    expect(posts).toEqual([{ url: `https://ntfy.example.com/ek-alerts/${eventTag(closed.key)}/clear`, method: 'PUT', authorization: 'Bearer tk_1', body: 'undefined' }])
    expect(kinds.discord.close).toBeUndefined()
    expect(kinds.slack.close).toBeUndefined()
    expect(kinds.webhook.close).toBeUndefined()
  })

  it('says why ntfy did not clear, as an old server that knows no sequence ids answers', async () => {
    const { deps } = setup(() => new Response('{"code":40401,"http":404,"error":"page not found"}', { status: 404 }))
    const clear = onewayKinds(deps).ntfy.close!({ id: 'c1', kind: 'ntfy', name: 'ntfy', address: '', events: [] }, { server: 'https://ntfy.sh', topic: 'ek', token: '' }, { key: 'k', title: 't', body: 'b', path: '/' })
    expect(await reasonOf(clear)).toBe('notify.hookFailed: HTTP 404: page not found')
  })

  it('refuses to send without a kept address', async () => {
    const { posts, deps } = setup(() => new Response('{}'))
    const send = onewayKinds(deps).slack.send({ id: 'c1', kind: 'slack', name: 'Slack', address: '', events: [] }, undefined, message)
    expect(await reasonOf(send)).toBe('notify.hookNotSet: ')
    expect(posts).toHaveLength(0)
  })
})

describe('answerReason', () => {
  it('takes ntfy\'s error, Slack\'s plain words, and nothing of an HTML page', () => {
    expect(answerReason(401, '{"code":40101,"http":401,"error":"unauthorized"}')).toBe('HTTP 401: unauthorized')
    expect(answerReason(404, 'no_service')).toBe('HTTP 404: no_service')
    expect(answerReason(502, '<html><body>Bad gateway</body></html>')).toBe('HTTP 502')
  })
})

describe('addOneway', () => {
  function adding(answer: () => Answer) {
    const { posts, deps } = setup(answer, null)
    let settings: NotifySettings = { ...DEFAULT_NOTIFY }
    const secrets: Record<string, unknown> = {}
    const delivered: string[] = []
    const add = addOneway.bind(null, {
      ...deps,
      settings: () => settings,
      save: (next) => (settings = next),
      setSecret: (channel, secret) => (secrets[channel] = secret),
      delivered: (channel) => delivered.push(channel),
    })
    return { add, posts, settings: () => settings, secrets, delivered }
  }

  it('sends a test message, then keeps the channel, its secret and a green lamp', async () => {
    const { add, posts, settings, secrets, delivered } = adding(() => new Response('', { status: 200 }))
    const id = await add('ntfy', { topic: 'ek-alerts' })
    expect(JSON.parse(posts[0]!.body)).toEqual({ topic: 'ek-alerts', title: 'Even Keel', message: 'A test message: this channel works', priority: 3 })
    expect(settings().channels).toEqual([{ id, kind: 'ntfy', name: 'ntfy', address: 'ntfy.sh/ek-alerts', events: [...DEFAULT_CHANNEL_EVENTS] }])
    expect(secrets[id]).toEqual({ server: 'https://ntfy.sh', topic: 'ek-alerts', token: '' })
    expect(delivered).toEqual([id])
  })

  it('shows a Discord channel by the webhook\'s name from its answer', async () => {
    const { add, settings } = adding(() => new Response(JSON.stringify({ id: '5', author: { username: 'Keel alerts' } })))
    await add('discord', { url: 'https://discord.com/api/webhooks/1/abc' })
    expect(settings().channels[0]).toMatchObject({ kind: 'discord', name: 'Discord', address: 'Keel alerts' })
  })

  it('makes no channel when the test message is refused, nor for a wrong field or kind', async () => {
    const { add, settings, secrets } = adding(() => new Response('invalid_token', { status: 403 }))
    expect(await reasonOf(add('slack', { url: 'https://hooks.slack.com/services/x' }))).toBe('notify.hookFailed: HTTP 403: invalid_token')
    expect(await reasonOf(add('slack', { url: 'https://example.com/x' }))).toBe('notify.slackAddress: ')
    expect(await reasonOf(add('pager', {}))).toBe('notify.unknownKind: ')
    expect(settings().channels).toEqual([])
    expect(secrets).toEqual({})
  })

  it('names a webhook channel in the language of the settings', async () => {
    const { add, settings } = adding(() => new Response(''))
    await add('webhook', { url: 'http://ha.example.com:8123/api/webhook/x' })
    expect(settings().channels[0]).toMatchObject({ name: 'Webhook', address: 'ha.example.com:8123' })
  })
})
