import { useEffect, useState } from 'react'
import { NoticeError } from '../../../src/notice/notice.js'
import { appThat } from '../desktop/app.js'
import type { EvenKeelApp } from '../desktop/bridge.js'
import { say } from '../i18n/index.js'
import { pushTexts } from '../i18n/push-texts.js'
import { useLive } from '../live/context.js'
import { whilePressed } from '../live/press.js'

/**
 * Whether this browser can take the "Browser and phone" channel's pushes (BTN-2033): `insecure` — the page is open
 * by plain http:// on another address; `iosBrowser` — an iPhone or iPad tab, where only the Home Screen app gets
 * pushes; `blocked` — the person refused notifications in the browser.
 */
export type PushSupport = 'ok' | 'insecure' | 'iosBrowser' | 'unsupported' | 'blocked'

export interface PushEnvironment {
  secure: boolean
  userAgent: string
  touchPoints: number
  /** Opened as an installed app (the Home Screen on an iPhone). */
  standalone: boolean
  /** The browser has a service worker and `PushManager`. */
  push: boolean
  permission: NotificationPermission | null
}

const APPLE_MOBILE = /iPhone|iPad|iPod/
const APPLE_DESKTOP = /Macintosh/

export function pushSupportOf(env: PushEnvironment): PushSupport {
  if (!env.secure) return 'insecure'
  const appleMobile = APPLE_MOBILE.test(env.userAgent) || (APPLE_DESKTOP.test(env.userAgent) && env.touchPoints > 1)
  if (appleMobile && !env.standalone) return 'iosBrowser'
  if (!env.push) return 'unsupported'
  return env.permission === 'denied' ? 'blocked' : 'ok'
}

const base64url = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

export function keyBytes(key: string): Uint8Array<ArrayBuffer> {
  const plain = atob(key.replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(plain, (char) => char.charCodeAt(0))
}

/** The id the service gives a subscription (`deviceIdOf` of src/notify/webpush/devices.ts). */
export async function browserDeviceId(endpoint: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint))
  return base64url(new Uint8Array(digest)).slice(0, 22)
}

export function keyMatches(subscribed: ArrayBuffer | null, key: string): boolean {
  return subscribed !== null && base64url(new Uint8Array(subscribed)) === key
}

/** What the page needs of this browser's push machinery; `dev:fake` puts its own in (`setPushBrowser`). */
export interface PushBrowser {
  /** The desktop app, not a browser: the texts name it so. */
  app: boolean
  support(): PushSupport
  /** This browser's subscription's device id; `null` — not subscribed. */
  current(): Promise<string | null>
  permit(): Promise<NotificationPermission>
  /** Subscribes with the channel's key, replacing a subscription of another key; gives the subscription and its id. */
  subscribe(key: string): Promise<{ device: string; json: PushSubscriptionJSON }>
  unsubscribe(): Promise<void>
}

const SCRIPT = '/sw.js'

const registration = () => navigator.serviceWorker.getRegistration('/')

const realBrowser: PushBrowser = {
  app: false,
  support: () =>
    pushSupportOf({
      secure: window.isSecureContext,
      userAgent: navigator.userAgent,
      touchPoints: navigator.maxTouchPoints,
      standalone: matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true,
      push: 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window,
      permission: 'Notification' in window ? Notification.permission : null,
    }),
  async current() {
    if (!('serviceWorker' in navigator)) return null
    const subscription = await (await registration())?.pushManager.getSubscription()
    return subscription == null ? null : browserDeviceId(subscription.endpoint)
  },
  permit: () => Notification.requestPermission(),
  async subscribe(key) {
    await navigator.serviceWorker.register(SCRIPT, { scope: '/' })
    const ready = await navigator.serviceWorker.ready
    const old = await ready.pushManager.getSubscription()
    if (old !== null && !keyMatches(old.options.applicationServerKey, key)) await old.unsubscribe()
    const subscription =
      old !== null && keyMatches(old.options.applicationServerKey, key)
        ? old
        : await ready.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) })
    return { device: await browserDeviceId(subscription.endpoint), json: subscription.toJSON() }
  },
  async unsubscribe() {
    await (await (await registration())?.pushManager.getSubscription())?.unsubscribe()
  },
}

/** The desktop app (BTN-2363): the hub sends its pushes over the page's own event stream (`appEvents`), so plain http:// does as well. */
export const appPushBrowser = ({ device }: Pick<EvenKeelApp, 'device'>): PushBrowser => ({
  app: true,
  support: () => 'ok',
  current: async () => device.id,
  permit: async () => 'granted',
  subscribe: async () => ({ device: device.id, json: { endpoint: device.endpoint, keys: { p256dh: '', auth: '' } } }),
  unsubscribe: async () => {},
})

const app = typeof window === 'undefined' ? null : appThat('notify', window.evenKeelApp)

/**
 * The notifications the open page takes off the shade (BTN-2157): those of the events closed (`notify.closed`) and
 * every replacement saying how one closed (`data.closed`, `web/public/sw.js`).
 */
export function shadeToClear<T extends Pick<Notification, 'tag' | 'data'>>(shown: readonly T[], closed: readonly string[]): T[] {
  const tags = new Set(closed)
  return shown.filter((each) => (each.tag !== '' && tags.has(each.tag)) || (each.data as { closed?: unknown } | null)?.closed === true)
}

async function clearShade(closed: readonly string[]): Promise<void> {
  if (document.visibilityState !== 'visible') return
  if (app !== null) return app.clear(closed)
  if (!('serviceWorker' in navigator)) return
  const shown = (await (await registration())?.getNotifications()) ?? []
  for (const each of shadeToClear(shown, closed)) each.close()
}

/** While the page is in sight it keeps the shade of this device clear of closed events, also once it comes back in sight. */
export function useShadeClear(closed: readonly string[] | undefined): void {
  const key = (closed ?? []).join(' ')
  useEffect(() => {
    const tags = key === '' ? [] : key.split(' ')
    const clear = () => void clearShade(tags).catch(() => {})
    clear()
    document.addEventListener('visibilitychange', clear)
    return () => document.removeEventListener('visibilitychange', clear)
  }, [key])
}

let browser = app === null ? realBrowser : appPushBrowser(app)

/** The person did not allow notifications in the browser's prompt. */
class Refused extends Error {}

export function setPushBrowser(next: PushBrowser): void {
  browser = next
}

/**
 * This browser and the channel: whether it can take pushes, its device id (`undefined` while reading), turning it on
 * and off. `key` is the channel's key; `null` — no channel yet, the service makes it on `notify/push/key`.
 */
export function useThisBrowser() {
  const { query, command } = useLive()
  const [support, setSupport] = useState<PushSupport>(() => browser.support())
  const [device, setDevice] = useState<string | null | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    browser.current().then(
      (id) => live && setDevice(id),
      () => live && setDevice(null),
    )
    return () => {
      live = false
    }
  }, [])

  const run = async (work: () => Promise<void>): Promise<boolean> => {
    setBusy(true)
    setFailure(null)
    try {
      await whilePressed(work)
      return true
    } catch (reason) {
      if (reason instanceof NoticeError) setFailure(say(reason.notice))
      else if (reason instanceof Refused) setFailure(pushTexts().notAllowed)
      else setFailure(pushTexts().browserFailed(reason instanceof Error ? reason.message : String(reason)))
      return false
    } finally {
      setBusy(false)
    }
  }

  // The permission is asked before anything else is awaited: Safari grants it only straight from the press.
  const enable = (key: string | null) =>
    run(async () => {
      const permission = await browser.permit()
      if (permission !== 'granted') {
        if (permission === 'denied') setSupport('blocked')
        throw new Refused()
      }
      const channelKey = key ?? ((await query('notify/push/key', {})) as { key: string }).key
      const subscription = await browser.subscribe(channelKey)
      await command('notify/push/add', { subscription: subscription.json, agent: navigator.userAgent })
      setDevice(subscription.device)
    })

  const disable = () =>
    run(async () => {
      if (device != null) await command('notify/push/remove', { device })
      await browser.unsubscribe()
      setDevice(null)
    })

  const create = () => run(async () => void (await query('notify/push/key', {})))

  return { app: browser.app, support, device, busy, failure, enable, disable, create }
}
