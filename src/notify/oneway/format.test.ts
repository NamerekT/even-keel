import { describe, expect, it } from 'vitest'
import { DIGEST_SOURCE, type NotifyMessage } from '../texts.js'
import { eventTag } from '../closing.js'
import { requestOf } from './format.js'

const message = (fields: Partial<NotifyMessage> = {}): NotifyMessage => ({
  title: 'shop-app · SHOP-142',
  body: 'A session waits for an answer: Left or right?',
  path: '/p/p1#SHOP-142',
  action: null,
  urgent: true,
  source: { event: 'ask', project: { id: 'p1', name: 'shop-app' }, task: 'SHOP-142' },
  ...fields,
})
const context = { link: 'https://keel.example.com/p/p1#SHOP-142', label: 'Open the chat on the page', at: '2026-12-08T10:00:00.000Z' }
const bodyOf = (request: { body: string }) => JSON.parse(request.body) as Record<string, unknown>

describe('requestOf', () => {
  it('posts ntfy\'s JSON to the server\'s root, the tap opening the page, louder when needed, the token as a bearer', () => {
    const request = requestOf('ntfy', { server: 'https://ntfy.sh', topic: 'ek', token: 'tk_1' }, message(), context)
    expect(request.url).toBe('https://ntfy.sh/')
    expect(request.headers.authorization).toBe('Bearer tk_1')
    expect(bodyOf(request)).toEqual({ topic: 'ek', title: 'shop-app · SHOP-142', message: 'A session waits for an answer: Left or right?', priority: 4, click: context.link })
  })

  it('gives an event\'s ntfy message its sequence id: a repeat updates it, a closed one is cleared by it', () => {
    const key = 'ask|p1|SHOP-142|q1'
    const request = requestOf('ntfy', { server: 'https://ntfy.sh', topic: 'ek', token: '' }, message({ stamp: { key, at: context.at } }), context)
    expect(request.headers['x-sequence-id']).toBe(eventTag(key))
    expect(requestOf('ntfy', { server: 'https://ntfy.sh', topic: 'ek', token: '' }, message(), context).headers['x-sequence-id']).toBeUndefined()
  })

  it('sends ntfy no token and no tap when there are none', () => {
    const request = requestOf('ntfy', { server: 'https://ntfy.sh', topic: 'ek', token: '' }, message({ urgent: false }), { ...context, link: null })
    expect(request.headers.authorization).toBeUndefined()
    expect(bodyOf(request)).toEqual({ topic: 'ek', title: 'shop-app · SHOP-142', message: 'A session waits for an answer: Left or right?', priority: 3 })
  })

  it('gives Discord an embed with the page\'s link, waits for the message and pings nobody', () => {
    const request = requestOf('discord', { url: 'https://discord.com/api/webhooks/1/abc?thread_id=9' }, message(), context)
    expect(request.url).toBe('https://discord.com/api/webhooks/1/abc?thread_id=9&wait=true')
    expect(bodyOf(request)).toEqual({
      embeds: [{ title: 'shop-app · SHOP-142', description: `A session waits for an answer: Left or right?\n\n[Open the chat on the page](${context.link})`, color: 0xd9534f }],
      allowed_mentions: { parse: [] },
    })
  })

  it('keeps Discord\'s description within 4096 with the link in it', () => {
    const request = requestOf('discord', { url: 'https://discord.com/api/webhooks/1/abc' }, message({ body: 'x'.repeat(5000) }), context)
    const [embed] = bodyOf(request).embeds as { description: string }[]
    expect(embed!.description.length).toBe(4096)
    expect(embed!.description.endsWith(`(${context.link})`)).toBe(true)
  })

  it('gives Slack its text with the title in bold, the link as mrkdwn and <, > and & escaped', () => {
    const request = requestOf('slack', { url: 'https://hooks.slack.com/services/x' }, message({ body: 'a <b> & c' }), context)
    expect(request.url).toBe('https://hooks.slack.com/services/x')
    expect(bodyOf(request)).toEqual({ text: `*shop-app · SHOP-142*\na &lt;b&gt; &amp; c\n<${context.link}|Open the chat on the page>`, unfurl_links: false, unfurl_media: false })
  })

  it('posts the webhook the event\'s JSON', () => {
    const request = requestOf('webhook', { url: 'http://ha.example.com/api/webhook/id' }, message(), context)
    expect(request.headers['content-type']).toBe('application/json')
    expect(bodyOf(request)).toEqual({
      event: 'ask',
      group: 'need',
      project: { id: 'p1', name: 'shop-app' },
      task: 'SHOP-142',
      title: 'shop-app · SHOP-142',
      text: 'A session waits for an answer: Left or right?',
      url: context.link,
      path: '/p/p1#SHOP-142',
      urgent: true,
      at: '2026-12-08T10:00:00.000Z',
    })
  })

  it('gives a digest no group, no project and no task', () => {
    const request = requestOf('webhook', { url: 'http://ha.example.com/hook' }, message({ source: DIGEST_SOURCE, urgent: false, path: '/' }), { ...context, link: null })
    expect(bodyOf(request)).toMatchObject({ event: 'digest', group: null, project: null, task: null, url: null, path: '/' })
  })
})
