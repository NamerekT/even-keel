import { randomUUID } from 'node:crypto'
import type { Language } from '../../language.js'
import { fail } from '../../notice/notice.js'
import type { ClosedMessage } from '../closing.js'
import type { ChannelKind } from '../kinds.js'
import { DEFAULT_CHANNEL_EVENTS, type NotifySettings } from '../model.js'
import { TEST_SOURCE, textsOf, type NotifyMessage } from '../texts.js'
import { isOnewayKind, ONEWAY_KINDS, onewaySecretOf, storedSecretOf, type NtfySecret, type OnewayInput, type OnewayKind, type OnewaySecret } from './fields.js'
import { ntfyClearRequest, requestOf } from './format.js'

const TIMEOUT_MS = 15_000
/** The most of a refusal's own words a reason keeps. */
const DETAIL_MOST = 120

export interface OnewayDeps {
  language: () => Language
  /** The page's outside address for the links; `null` — none known: the message goes without one. */
  origin: () => string | null
  fetch?: typeof fetch
  now?: () => Date
}

export const linkOf = (origin: string | null, path: string): string | null => (origin === null ? null : `${origin.replace(/\/+$/, '')}${path}`)

/** A network error's cause, never the address: it may hold the webhook's secret path. */
function networkReason(error: unknown): string {
  if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) return 'timeout'
  const cause = error instanceof Error ? (error.cause as { code?: unknown; message?: unknown } | undefined) : undefined
  if (typeof cause?.code === 'string') return cause.code
  return error instanceof Error ? error.message : String(error)
}

/** The status and the channel's own words: ntfy's `error`, Discord's `message`, Slack's plain text. */
export function answerReason(status: number, text: string): string {
  let detail = text.trim()
  try {
    const json = JSON.parse(detail) as { error?: unknown; message?: unknown }
    detail = typeof json.error === 'string' ? json.error : typeof json.message === 'string' ? json.message : ''
  } catch {
    // An HTML page of a proxy says nothing a person can use.
    if (detail.startsWith('<')) detail = ''
  }
  detail = detail.split('\n')[0]!.slice(0, DETAIL_MOST)
  return detail === '' ? `HTTP ${status}` : `HTTP ${status}: ${detail}`
}

/** Sends one message; the answer's JSON (Discord's message), or `null`. Throws `notify.hookFailed` with why. */
export async function postOneway(kind: OnewayKind, secret: OnewaySecret, message: NotifyMessage, deps: OnewayDeps): Promise<unknown> {
  const texts = textsOf(deps.language())
  const context = {
    link: linkOf(deps.origin(), message.path),
    label: message.source.event === 'ask' ? texts.chatOnPage : texts.onPage,
    at: (deps.now?.() ?? new Date()).toISOString(),
  }
  const request = requestOf(kind, secret, message, context)
  let response: Response
  try {
    response = await (deps.fetch ?? fetch)(request.url, { method: 'POST', headers: request.headers, body: request.body, signal: AbortSignal.timeout(TIMEOUT_MS) })
  } catch (error) {
    throw fail('notify.hookFailed', { kind, reason: networkReason(error) })
  }
  const text = await response.text().catch(() => '')
  if (!response.ok) throw fail('notify.hookFailed', { kind, reason: answerReason(response.status, text) })
  try {
    return JSON.parse(text) as unknown
  } catch {
    return null
  }
}

/** Clears a closed event's ntfy notification (BTN-2060); throws `notify.hookFailed` with why, as an old server's 404. */
async function clearNtfy(secret: NtfySecret, closed: ClosedMessage, deps: OnewayDeps): Promise<void> {
  const request = ntfyClearRequest(secret, closed.key)
  let response: Response
  try {
    response = await (deps.fetch ?? fetch)(request.url, { method: 'PUT', headers: request.headers, signal: AbortSignal.timeout(TIMEOUT_MS) })
  } catch (error) {
    throw fail('notify.hookFailed', { kind: 'ntfy', reason: networkReason(error) })
  }
  const text = await response.text().catch(() => '')
  if (!response.ok) throw fail('notify.hookFailed', { kind: 'ntfy', reason: answerReason(response.status, text) })
}

/** The kinds `channelKinds` sends through. Discord, Slack and the webhook keep a chat's history: nothing of it is closed. */
export const onewayKinds = (deps: OnewayDeps): Record<OnewayKind, ChannelKind> =>
  Object.fromEntries(
    ONEWAY_KINDS.map((kind) => {
      const secretOf = (value: unknown) => {
        const secret = storedSecretOf(kind, value)
        if (secret === null) throw fail('notify.hookNotSet', {})
        return secret
      }
      const channelKind: ChannelKind = {
        async send(_channel, value, message) {
          await postOneway(kind, secretOf(value), message, deps)
        },
        ...(kind === 'ntfy' ? { close: (_channel, value, closed) => clearNtfy(secretOf(value) as NtfySecret, closed, deps) } : {}),
      }
      return [kind, channelKind]
    }),
  ) as Record<OnewayKind, ChannelKind>

export interface OnewayAddDeps extends OnewayDeps {
  settings: () => NotifySettings
  save: (settings: NotifySettings) => void
  setSecret: (channel: string, secret: OnewaySecret) => void
  /** The test message went through: the new card's lamp is green. */
  delivered: (channel: string) => void
}

const discordName = (answer: unknown): string => {
  const name = (answer as { author?: { username?: unknown } } | null)?.author?.username
  return typeof name === 'string' ? name : ''
}

/**
 * "New channel" of a one-way kind (BTN-2035): the fields checked, a test message sent — a channel that does not take
 * it is not made, the dialog says why — then the channel and its secret are kept. Answers the new channel's id.
 */
export async function addOneway(deps: OnewayAddDeps, kind: string, input: OnewayInput): Promise<string> {
  if (!isOnewayKind(kind)) throw fail('notify.unknownKind', { kind })
  const { secret, address } = onewaySecretOf(kind, input)
  const texts = textsOf(deps.language())
  const test: NotifyMessage = { title: 'Even Keel', body: texts.test, path: '/', action: null, urgent: false, source: TEST_SOURCE }
  const answer = await postOneway(kind, secret, test, deps)
  const id = randomUUID()
  const name = kind === 'ntfy' ? 'ntfy' : kind === 'discord' ? 'Discord' : kind === 'slack' ? 'Slack' : texts.webhook
  deps.setSecret(id, secret)
  const settings = deps.settings()
  const channel = { id, kind, name, address: kind === 'discord' ? discordName(answer) : address, events: [...DEFAULT_CHANNEL_EVENTS] }
  deps.save({ ...settings, channels: [...settings.channels, channel] })
  deps.delivered(id)
  return id
}
