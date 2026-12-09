// The page's service worker (BTN-2033): it shows the "Browser and phone" channel's pushes and answers their buttons.
// The payload is `PushPayload` of src/notify/webpush/kind.ts.

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('push', (event) => {
  const payload = readPayload(event)
  if (payload === null) return
  event.waitUntil(self.registration.showNotification(payload.title, optionsOf(payload)))
})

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
    data: { path: payload.path, act: payload.act },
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
  event.waitUntil(choice !== '' && choice !== 'open' && act !== null ? answer(act, choice, path) : openPage(path))
})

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
