import { fail } from '../../notice/notice.js'

/** The channels that only send (BTN-2035): no buttons, a message comes with a link to the page. */
export const ONEWAY_KINDS = ['ntfy', 'discord', 'slack', 'webhook'] as const
export type OnewayKind = (typeof ONEWAY_KINDS)[number]

export const isOnewayKind = (value: unknown): value is OnewayKind => typeof value === 'string' && (ONEWAY_KINDS as readonly string[]).includes(value)

/** What `notify.secrets` keeps for an ntfy channel; `token` `''` — the topic takes anyone's messages. */
export interface NtfySecret {
  server: string
  topic: string
  token: string
}

/** What `notify.secrets` keeps for a Discord, Slack or webhook channel: its address, a secret in itself. */
export interface HookSecret {
  url: string
}

export type OnewaySecret = NtfySecret | HookSecret

/** The "New channel" form's fields: ntfy's server, topic and token, the others' address. */
export interface OnewayInput {
  server?: string
  topic?: string
  token?: string
  url?: string
}

export const DEFAULT_NTFY_SERVER = 'https://ntfy.sh'
/** ntfy's own rule for a topic's name. */
const TOPIC = /^[-_A-Za-z0-9]{1,64}$/
const DISCORD_HOSTS = ['discord.com', 'discordapp.com', 'canary.discord.com', 'ptb.discord.com']
const SLACK_HOSTS = ['hooks.slack.com', 'hooks.slack-gov.com']

function httpUrl(text: string): URL | null {
  try {
    const url = new URL(text.trim())
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : null
  } catch {
    return null
  }
}

const isDiscord = (url: URL) => DISCORD_HOSTS.includes(url.hostname) && url.pathname.startsWith('/api/webhooks/')
const isSlack = (url: URL) => SLACK_HOSTS.includes(url.hostname)

/**
 * The secret of a new channel from the form and what its card shows: an ntfy topic's address, a webhook's host,
 * nothing for Discord and Slack (their addresses are secrets through and through). Throws what is wrong with a field.
 */
export function onewaySecretOf(kind: OnewayKind, input: OnewayInput): { secret: OnewaySecret; address: string } {
  if (kind === 'ntfy') {
    const server = httpUrl(input.server?.trim() || DEFAULT_NTFY_SERVER)
    if (server === null) throw fail('notify.ntfyServer', {})
    const topic = (input.topic ?? '').trim()
    if (!TOPIC.test(topic)) throw fail('notify.ntfyTopic', {})
    const path = server.pathname.replace(/\/+$/, '')
    return { secret: { server: `${server.origin}${path}`, topic, token: (input.token ?? '').trim() }, address: `${server.host}${path}/${topic}` }
  }
  const url = httpUrl(input.url ?? '')
  if (kind === 'discord') {
    if (url === null || url.protocol !== 'https:' || !isDiscord(url)) throw fail('notify.discordAddress', {})
    return { secret: { url: url.href }, address: '' }
  }
  if (kind === 'slack') {
    if (url === null || url.protocol !== 'https:' || !isSlack(url)) throw fail('notify.slackAddress', {})
    return { secret: { url: url.href }, address: '' }
  }
  if (url === null) throw fail('notify.hookAddress', {})
  // Slack and Discord take only their own shape of a message: our JSON would be refused.
  if (isSlack(url)) throw fail('notify.hookIsKind', { kind: 'Slack' })
  if (isDiscord(url)) throw fail('notify.hookIsKind', { kind: 'Discord' })
  return { secret: { url: url.href }, address: url.host }
}

/** The secret kept for a channel, if it has the kind's shape. */
export function storedSecretOf(kind: OnewayKind, value: unknown): OnewaySecret | null {
  const secret = value as Partial<NtfySecret & HookSecret> | null | undefined
  if (typeof secret !== 'object' || secret === null) return null
  if (kind === 'ntfy') {
    if (typeof secret.server !== 'string' || typeof secret.topic !== 'string') return null
    return { server: secret.server, topic: secret.topic, token: typeof secret.token === 'string' ? secret.token : '' }
  }
  return typeof secret.url === 'string' ? { url: secret.url } : null
}
