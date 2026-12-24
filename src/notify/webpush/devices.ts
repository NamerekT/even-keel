import { createHash, randomUUID } from 'node:crypto'
import { deviceOf } from '../../access/device-name.js'
import type { Language } from '../../language.js'
import { fail } from '../../notice/notice.js'
import { DEFAULT_CHANNEL_EVENTS, type NotifyChannel, type NotifySettings, type PushChannelView, type PushDeviceView } from '../model.js'
import { textsOf } from '../texts.js'
import { newVapidKeys, type VapidKeys } from './crypto.js'

export const PUSH_KIND = 'webpush'

/** A browser turned on: its subscription and what the page shows of it. */
export interface PushDevice extends PushDeviceView {
  endpoint: string
  p256dh: string
  auth: string
}

/** What `notify.secrets` keeps for a Web Push channel: the application server's keys and the browsers. */
export interface PushSecret {
  vapid: VapidKeys
  devices: PushDevice[]
}

/** A browser's `PushSubscription.toJSON()`. */
export interface PushSubscriptionJson {
  endpoint: string
  keys: { p256dh: string; auth: string }
}

/** A browser's id: the page computes the same from its own subscription to find "this browser". */
export const deviceIdOf = (endpoint: string): string => createHash('sha256').update(endpoint).digest('base64url').slice(0, 22)

const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''

/** The desktop app's page (`AppPushes`, `app.ts`): no push service, so no keys. */
export const isAppEndpoint = (endpoint: string): boolean => /^app:[A-Za-z0-9-]{16,64}$/.test(endpoint)

export function pushSecretOf(value: unknown): PushSecret | null {
  const secret = value as Partial<PushSecret> | null | undefined
  if (typeof secret !== 'object' || secret === null || !isText(secret.vapid?.publicKey) || !isText(secret.vapid.privateKey) || !Array.isArray(secret.devices)) return null
  return { vapid: secret.vapid, devices: secret.devices.filter((each) => isText(each?.id) && isText(each.endpoint) && (isAppEndpoint(each.endpoint) || (isText(each.p256dh) && isText(each.auth)))) }
}

const bytes = (value: unknown) => (typeof value === 'string' ? Buffer.from(value, 'base64url').length : 0)

function subscriptionOf(value: PushSubscriptionJson): PushSubscriptionJson {
  if (typeof value?.endpoint === 'string' && isAppEndpoint(value.endpoint)) return { endpoint: value.endpoint, keys: { p256dh: '', auth: '' } }
  let url: URL | null = null
  try {
    url = new URL(value.endpoint)
  } catch {
    // checked below
  }
  // A public key is an uncompressed P-256 point, the auth secret 16 bytes (RFC 8291).
  if (url?.protocol !== 'https:' || bytes(value.keys?.p256dh) !== 65 || bytes(value.keys?.auth) !== 16) throw fail('request.required', { field: 'subscription' })
  return { endpoint: value.endpoint, keys: { p256dh: value.keys.p256dh, auth: value.keys.auth } }
}

export interface PushDevicesDeps {
  settings: () => NotifySettings
  save: (settings: NotifySettings) => void
  secret: (channel: string) => unknown
  setSecret: (channel: string, secret: PushSecret) => void
  language: () => Language
  now?: () => Date
}

/**
 * The browsers of the Web Push channel (BTN-2033): one channel a hub, made with its keys when the first browser asks
 * for the key; each browser is turned on from its own page and may be removed from any.
 */
export class PushDevices {
  constructor(private readonly deps: PushDevicesDeps) {}

  private channel(): NotifyChannel | undefined {
    return this.deps.settings().channels.find((each) => each.kind === PUSH_KIND)
  }

  /** The key a browser subscribes with; the channel and its keys are made on the first call. */
  key(): { channel: string; key: string } {
    let channel = this.channel()
    if (channel === undefined) {
      const settings = this.deps.settings()
      channel = { id: randomUUID(), kind: PUSH_KIND, name: textsOf(this.deps.language()).push, address: '', events: [...DEFAULT_CHANNEL_EVENTS] }
      this.deps.save({ ...settings, channels: [...settings.channels, channel] })
    }
    let secret = pushSecretOf(this.deps.secret(channel.id))
    if (secret === null) {
      secret = { vapid: newVapidKeys(), devices: [] }
      this.deps.setSecret(channel.id, secret)
    }
    return { channel: channel.id, key: secret.vapid.publicKey }
  }

  /** A browser turned on from its page: kept once by its endpoint, named by its `User-Agent`. */
  add(value: PushSubscriptionJson, userAgent: string | undefined): void {
    const subscription = subscriptionOf(value)
    const channel = this.channel()
    const secret = channel === undefined ? null : pushSecretOf(this.deps.secret(channel.id))
    if (channel === undefined || secret === null) throw fail('notify.unknownChannel', { id: PUSH_KIND })
    const id = deviceIdOf(subscription.endpoint)
    const device: PushDevice = { id, ...deviceOf(userAgent), at: (this.deps.now?.() ?? new Date()).toISOString(), endpoint: subscription.endpoint, ...subscription.keys }
    const devices = secret.devices.some((each) => each.id === id) ? secret.devices.map((each) => (each.id === id ? device : each)) : [...secret.devices, device]
    this.deps.setSecret(channel.id, { ...secret, devices })
  }

  /** "Turn off here" or "Remove": the browser gets no more pushes; one already gone is no error. */
  remove(device: string): void {
    const channel = this.channel()
    if (channel !== undefined) this.drop(channel.id, [device])
  }

  /** Whether the browser or app of this id is turned on. */
  has(device: string): boolean {
    const channel = this.channel()
    return channel !== undefined && pushSecretOf(this.deps.secret(channel.id))?.devices.some((each) => each.id === device) === true
  }

  /** The push service gave these up (the browser unsubscribed, the site's data was cleared). */
  drop(channel: string, devices: string[]): void {
    const secret = pushSecretOf(this.deps.secret(channel))
    if (secret === null || !secret.devices.some((each) => devices.includes(each.id))) return
    this.deps.setSecret(channel, { ...secret, devices: secret.devices.filter((each) => !devices.includes(each.id)) })
  }

  view(): Record<string, PushChannelView> {
    const view: Record<string, PushChannelView> = {}
    for (const channel of this.deps.settings().channels) {
      if (channel.kind !== PUSH_KIND) continue
      const secret = pushSecretOf(this.deps.secret(channel.id))
      if (secret === null) continue
      view[channel.id] = { key: secret.vapid.publicKey, devices: secret.devices.map(({ id, browser, system, at }) => ({ id, browser, system, at })) }
    }
    return view
  }
}
