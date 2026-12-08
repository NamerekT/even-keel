import type { Language } from '../../language.js'
import { fail } from '../../notice/notice.js'
import type { ChannelKind } from '../kinds.js'
import type { NotifyChannel } from '../model.js'
import { textsOf, type NotifyMessage } from '../texts.js'
import { encryptPayload, vapidAuthorization } from './crypto.js'
import { pushSecretOf, type PushDevice } from './devices.js'

/** Chrome shows at most two buttons on a notification (`Notification.maxActions`). */
export const MAX_BUTTONS = 2
/** The system shows a couple of lines of the text; the rest is on the page. */
const MAX_TITLE = 120
const MAX_BODY = 600
/** A push the browser could not get within a day is stale: its action is gone by then too (`ACTION_TTL_MS`). */
const TTL_S = 24 * 3600

/**
 * What the service worker (`web/public/sw.js`) gets: the texts, the page's path a tap opens, the buttons, and the
 * action a button's `action` answers through `notify/act` — `open` is the button that only opens the page.
 */
export interface PushPayload {
  title: string
  body: string
  path: string
  urgent: boolean
  buttons: { action: string; title: string }[]
  act: { id: string; via: string } | null
}

const clip = (text: string, most: number) => (text.length <= most ? text : `${text.slice(0, most - 1)}…`)

export function pushPayload(message: NotifyMessage, channel: NotifyChannel, language: Language): PushPayload {
  const { title, body, path, urgent, action } = message
  const base = { title: clip(title, MAX_TITLE), body: clip(body, MAX_BODY), path, urgent }
  if (action === null) return { ...base, buttons: [], act: null }
  // More options than buttons: none is offered over the others, the tap opens the chat with all of them.
  if (action.choices.length > MAX_BUTTONS) return { ...base, buttons: [{ action: 'open', title: textsOf(language).openChat }], act: null }
  return { ...base, buttons: action.choices.map((choice) => ({ action: choice.id, title: clip(choice.label, 40) })), act: { id: action.id, via: channel.name } }
}

export interface WebPushDeps {
  language: () => Language
  dropDevices: (channel: string, devices: string[]) => void
  fetch?: typeof fetch
  now?: () => Date
}

type Outcome = { kind: 'sent' } | { kind: 'gone'; device: string } | { kind: 'failed'; reason: string }

/** Web Push (BTN-2033, `docs/notify.md`): the message encrypted for each browser of the channel, signed with its keys. */
export function webPushKind(deps: WebPushDeps): ChannelKind {
  const post = deps.fetch ?? fetch
  async function pushTo(device: PushDevice, payload: Buffer, authorization: string, urgent: boolean): Promise<Outcome> {
    try {
      const response = await post(device.endpoint, {
        method: 'POST',
        headers: {
          'content-encoding': 'aes128gcm',
          'content-type': 'application/octet-stream',
          ttl: String(TTL_S),
          urgency: urgent ? 'high' : 'normal',
          authorization,
        },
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
  return {
    async send(channel, secret, message) {
      const push = pushSecretOf(secret)
      if (push === null || push.devices.length === 0) throw fail('notify.pushNoDevices', {})
      const payload = Buffer.from(JSON.stringify(pushPayload(message, channel, deps.language())))
      const now = deps.now?.() ?? new Date()
      const outcomes = await Promise.all(push.devices.map((device) => pushTo(device, payload, vapidAuthorization(device.endpoint, push.vapid, now), message.urgent)))
      const gone = outcomes.flatMap((each) => (each.kind === 'gone' ? [each.device] : []))
      if (gone.length > 0) deps.dropDevices(channel.id, gone)
      if (outcomes.some((each) => each.kind === 'sent')) return
      const failed = outcomes.find((each) => each.kind === 'failed')
      if (failed === undefined) throw fail('notify.pushNoDevices', {})
      throw fail('notify.pushFailed', { reason: failed.reason })
    },
  }
}
