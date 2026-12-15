// The page's service worker (BTN-2033): it shows the "Browser and phone" channel's pushes and answers their buttons.
// The payload is `PushPayload` of src/notify/webpush/kind.ts.

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('push', (event) => {
  const payload = readPayload(event)
  if (payload === null) return
  event.waitUntil(show(payload))
})

/**
 * A page of Even Keel in front shows the event in its own toast (BTN-2157): the system shows nothing then, and the
 * replacement of a closed event only takes its notification off the shade. Chrome asks a push to show something only
 * while no tab of the site is in front.
 */
async function show(payload) {
  if (!(await pageInFront())) return self.registration.showNotification(payload.title, optionsOf(payload))
  if (payload.silent !== true || typeof payload.tag !== 'string' || payload.tag === '') return
  for (const each of await self.registration.getNotifications({ tag: payload.tag })) each.close()
}

async function pageInFront() {
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  return windows.some((each) => each.focused && each.visibilityState === 'visible' && new URL(each.url).origin === self.location.origin)
}

/**
 * A tagged push replaces its event's notification (BTN-2060): an event again sounds again (`renotify`), the
 * replacement of a closed one does not (`silent`). The time is the event's, so a late push says how old it is.
 */
function optionsOf(payload) {
  const silent = payload.silent === true
  const options = {
    body: payload.body,
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    // `closed` — a replacement saying how its event closed: the open page takes it off the shade (BTN-2157).
    data: { path: payload.path, act: payload.act, closed: silent },
    actions: payload.buttons,
    requireInteraction: payload.urgent === true && !silent,
    silent,
  }
  // `renotify` without a tag is a TypeError in Chrome.
  if (typeof payload.tag === 'string' && payload.tag !== '') Object.assign(options, { tag: payload.tag, renotify: !silent })
  const at = typeof payload.at === 'string' ? Date.parse(payload.at) : Number.NaN
  if (!Number.isNaN(at)) options.timestamp = at
  return options
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const { path = '/', act = null } = event.notification.data ?? {}
  const choice = event.action
  event.waitUntil(Promise.all([choice !== '' && choice !== 'open' && act !== null ? answer(act, choice, path) : openPage(path), dismissed(event.notification)]))
})

self.addEventListener('notificationclose', (event) => event.waitUntil(dismissed(event.notification)))

/**
 * The person swiped the notification away or tapped it (BTN-2157): the hub sends this browser no "Answered" for it
 * once its event closes, which would only bring it back. A replacement or a digest tells nothing.
 */
async function dismissed(notification) {
  if (notification.tag === '' || notification.data?.closed === true) return
  const subscription = await self.registration.pushManager.getSubscription().catch(() => null)
  if (subscription === null) return
  await fetch('/api/notify/push/dismissed', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ tag: notification.tag, endpoint: subscription.endpoint }),
  }).catch(() => null)
}

function readPayload(event) {
  try {
    return event.data?.json() ?? null
  } catch {
    return null
  }
}

/** A choice's button answers without opening the page; an answer the service refuses (asked again, signed out) opens it. */
async function answer(act, choice, path) {
  const response = await fetch('/api/notify/act', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: act.id, choice, via: act.via }),
  }).catch(() => null)
  if (response === null || !response.ok) await openPage(path)
}

async function openPage(path) {
  const url = new URL(path, self.location.origin).href
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  const open = windows.find((each) => new URL(each.url).origin === self.location.origin)
  if (open === undefined) return self.clients.openWindow(url)
  await open.focus()
  return open.navigate(url).catch(() => self.clients.openWindow(url))
}
