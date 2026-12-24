import type { Language } from '../../language.js'
import { fail } from '../../notice/notice.js'
import { eventTag, type ClosedMessage } from '../closing.js'
import type { ChannelKind } from '../kinds.js'
import type { NotifyChannel } from '../model.js'
import { textsOf, type NotifyMessage } from '../texts.js'
import { encryptPayload, vapidAuthorization } from './crypto.js'
import { isAppEndpoint, pushSecretOf, type PushDevice } from './devices.js'

/** Chrome shows at most two buttons on a notification (`Notification.maxActions`). */
export const MAX_BUTTONS = 2
/** The system shows a couple of lines of the text; the rest is on the page. */
const MAX_TITLE = 120
const MAX_BODY = 600
/** A push the browser could not get within a day is stale: its action is gone by then too (`ACTION_TTL_MS`). */
const TTL_S = 24 * 3600

/**
 * What the service worker (`web/public/sw.js`) gets: the texts, the page's path a tap opens, the buttons, and the
 * action a button's `action` answers through `notify/act` — `open` is the button that only opens the page. `tag` —
 * the event's (`eventTag`), a notification of the same replaces the one shown, `null` — a digest or a test; `at` —
 * the event's time the system shows; `silent` — a replacement of a closed event's notification (BTN-2060).
 */
export interface PushPayload {
  title: string
  body: string
  path: string
  urgent: boolean
  buttons: { action: string; title: string }[]
  act: { id: string; via: string } | null
  tag: string | null
  at: string
  silent: boolean
}

const clip = (text: string, most: number) => (text.length <= most ? text : `${text.slice(0, most - 1)}…`)

export function pushPayload(message: NotifyMessage, channel: NotifyChannel, language: Language, now: Date): PushPayload {
  const { title, body, path, urgent, action, stamp } = message
  const base = { title: clip(title, MAX_TITLE), body: clip(body, MAX_BODY), path, urgent }
  const tail = { tag: stamp === undefined ? null : eventTag(stamp.key), at: stamp?.at ?? now.toISOString(), silent: false }
  if (action === null) return { ...base, buttons: [], act: null, ...tail }
  // More options than buttons: none is offered over the others, the tap opens the chat with all of them.
  if (action.choices.length > MAX_BUTTONS) return { ...base, buttons: [{ action: 'open', title: textsOf(language).openChat }], act: null, ...tail }
  return { ...base, buttons: action.choices.map((choice) => ({ action: choice.id, title: clip(choice.label, 40) })), act: { id: action.id, via: channel.name }, ...tail }
}

/** The replacement of a closed event's notification: its tag and title, the closing word, no buttons, no sound. */
export const closedPayload = (closed: ClosedMessage, now: Date): PushPayload => ({
  title: clip(closed.title, MAX_TITLE),
  body: closed.body,
  path: closed.path,
  urgent: false,
  buttons: [],
  act: null,
  tag: eventTag(closed.key),
  at: now.toISOString(),
  silent: true,
})

export interface WebPushDeps {
  language: () => Language
  dropDevices: (channel: string, devices: string[]) => void
  /** Hands a push to a desktop app's page (`AppPushes`). */
  toApp: (device: string, payload: PushPayload) => void
  fetch?: typeof fetch
  now?: () => Date
}

type Outcome = { kind: 'sent' } | { kind: 'gone'; device: string } | { kind: 'failed'; reason: string }

/** Web Push (BTN-2033, `docs/notify.md`): the message encrypted for each browser of the channel, signed with its keys. */
export function webPushKind(deps: WebPushDeps): ChannelKind {
  const post = deps.fetch ?? fetch
  const now = () => deps.now?.() ?? new Date()
  async function pushTo(device: PushDevice, payload: Buffer, authorization: string, headers: Record<string, string>): Promise<Outcome> {
    try {
      const response = await post(device.endpoint, {
        method: 'POST',
        headers: { 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: String(TTL_S), ...headers, authorization },
        body: new Uint8Array(encryptPayload(payload, device)),
        signal: AbortSignal.timeout(15_000),
      })
      // 404 and 410: the subscription is over for good (RFC 8030 §7.3).
      if (response.status === 404 || response.status === 410) return { kind: 'gone', device: device.id }
      if (!response.ok) return { kind: 'failed', reason: `HTTP ${response.status}` }
      return { kind: 'sent' }
    } catch (error) {
      return { kind: 'failed', reason: error instanceof Error ? error.message : String(error) }
    }
  }
  /**
   * To every browser of the channel but `skip`; delivered once one took it. A tagged push names its topic: one not
   * delivered yet is replaced.
   */
  async function pushAll(channel: NotifyChannel, secret: unknown, payload: PushPayload, urgent: boolean, skip: readonly string[] = []): Promise<void> {
    const push = pushSecretOf(secret)
    if (push === null || push.devices.length === 0) throw fail('notify.pushNoDevices', {})
    const devices = push.devices.filter((device) => !skip.includes(device.id))
    if (devices.length === 0) return
    const body = Buffer.from(JSON.stringify(payload))
    const headers: Record<string, string> = { urgency: urgent ? 'high' : 'normal', ...(payload.tag === null ? {} : { topic: payload.tag }) }
    const outcomes = await Promise.all(
      devices.map((device): Outcome | Promise<Outcome> => {
        if (!isAppEndpoint(device.endpoint)) return pushTo(device, body, vapidAuthorization(device.endpoint, push.vapid, now()), headers)
        deps.toApp(device.id, payload)
        return { kind: 'sent' }
      }),
    )
    const gone = outcomes.flatMap((each) => (each.kind === 'gone' ? [each.device] : []))
    if (gone.length > 0) deps.dropDevices(channel.id, gone)
    if (outcomes.some((each) => each.kind === 'sent')) return
    const failed = outcomes.find((each) => each.kind === 'failed')
    if (failed === undefined) throw fail('notify.pushNoDevices', {})
    throw fail('notify.pushFailed', { reason: failed.reason })
  }
  return {
    send: (channel, secret, message) => pushAll(channel, secret, pushPayload(message, channel, deps.language(), now()), message.urgent),
    // A push must show something (Chrome shows its own "updated in the background" otherwise): a replacement, never a
    // removal. A browser whose notification is gone already gets none: it would come back as "Answered" (BTN-2157).
    close: (channel, secret, closed) => pushAll(channel, secret, closedPayload(closed, now()), false, closed.dismissed),
  }
}
