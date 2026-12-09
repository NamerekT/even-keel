import { eventTag } from '../closing.js'
import { NOTIFY_EVENTS, type NotifyGroup } from '../model.js'
import type { MessageSource, NotifyMessage } from '../texts.js'
import type { HookSecret, NtfySecret, OnewayKind, OnewaySecret } from './fields.js'

/** One POST to a one-way channel. */
export interface OnewayRequest {
  url: string
  headers: Record<string, string>
  body: string
}

/** What a message needs besides itself: the page's link (`null` — no page address known), its label and the time. */
export interface OnewayContext {
  link: string | null
  label: string
  at: string
}

/**
 * The webhook's JSON (`docs/notify.md`): the event's kind and group (`digest` and `test` have none), the project, the
 * task or the project chat, the texts as the preview setting lets, the page's link and its path.
 */
export interface WebhookPayload {
  event: MessageSource['event']
  group: NotifyGroup | null
  project: MessageSource['project']
  task: string | null
  chat: MessageSource['chat']
  title: string
  text: string
  url: string | null
  path: string
  urgent: boolean
  at: string
}

/** Discord's embed colour of "You are needed". */
const URGENT_COLOR = 0xd9534f
const JSON_HEADERS = { 'content-type': 'application/json', 'user-agent': 'Even Keel' }

const clip = (text: string, most: number) => (text.length <= most ? text : `${text.slice(0, most - 1)}…`)

const ntfyAuth = (secret: NtfySecret): Record<string, string> => (secret.token === '' ? {} : { authorization: `Bearer ${secret.token}` })

/**
 * ntfy turns a message over 4096 bytes into an attachment: the text stays well under it. An event's message carries
 * its sequence id (ntfy 2.16): a repeat updates it, a closed one is cleared by it; an older server ignores the header.
 */
function ntfyRequest(secret: NtfySecret, message: NotifyMessage, context: OnewayContext): OnewayRequest {
  const headers: Record<string, string> = { ...JSON_HEADERS, ...ntfyAuth(secret) }
  if (message.stamp !== undefined) headers['x-sequence-id'] = eventTag(message.stamp.key)
  const body = { topic: secret.topic, title: clip(message.title, 250), message: clip(message.body, 3500), priority: message.urgent ? 4 : 3, ...(context.link === null ? {} : { click: context.link }) }
  return { url: `${secret.server}/`, headers, body: JSON.stringify(body) }
}

/** The PUT that clears an event's ntfy notification as read, on its topic with its token. */
export function ntfyClearRequest(secret: NtfySecret, key: string): { url: string; headers: Record<string, string> } {
  return { url: `${secret.server}/${encodeURIComponent(secret.topic)}/${eventTag(key)}/clear`, headers: { 'user-agent': 'Even Keel', ...ntfyAuth(secret) } }
}

/** `wait=true`: Discord answers with the message, whose author is the webhook's name the card shows. */
function discordRequest(secret: HookSecret, message: NotifyMessage, context: OnewayContext): OnewayRequest {
  const url = new URL(secret.url)
  url.searchParams.set('wait', 'true')
  const link = context.link === null ? '' : `\n\n[${context.label}](${context.link})`
  const embed = { title: clip(message.title, 256), description: `${clip(message.body, 4096 - link.length)}${link}`, ...(message.urgent ? { color: URGENT_COLOR } : {}) }
  // A session's text may hold "@everyone": nobody is pinged by it.
  return { url: url.href, headers: { ...JSON_HEADERS }, body: JSON.stringify({ embeds: [embed], allowed_mentions: { parse: [] } }) }
}

/** Slack's mrkdwn takes `&`, `<` and `>` only escaped. */
const mrkdwn = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

function slackRequest(secret: HookSecret, message: NotifyMessage, context: OnewayContext): OnewayRequest {
  const link = context.link === null ? '' : `\n<${context.link}|${mrkdwn(context.label)}>`
  const text = `*${mrkdwn(message.title)}*\n${mrkdwn(clip(message.body, 3000))}${link}`
  return { url: secret.url, headers: { ...JSON_HEADERS }, body: JSON.stringify({ text, unfurl_links: false, unfurl_media: false }) }
}

export function webhookPayload(message: NotifyMessage, context: OnewayContext): WebhookPayload {
  const { event, project, task, chat } = message.source
  return {
    event,
    group: event === 'digest' || event === 'test' ? null : NOTIFY_EVENTS[event].group,
    project,
    task,
    chat,
    title: message.title,
    text: message.body,
    url: context.link,
    path: message.path,
    urgent: message.urgent,
    at: context.at,
  }
}

/** The POST a message is to a channel of the kind. */
export function requestOf(kind: OnewayKind, secret: OnewaySecret, message: NotifyMessage, context: OnewayContext): OnewayRequest {
  if (kind === 'ntfy') return ntfyRequest(secret as NtfySecret, message, context)
  const hook = secret as HookSecret
  if (kind === 'discord') return discordRequest(hook, message, context)
  if (kind === 'slack') return slackRequest(hook, message, context)
  return { url: hook.url, headers: { ...JSON_HEADERS }, body: JSON.stringify(webhookPayload(message, context)) }
}
