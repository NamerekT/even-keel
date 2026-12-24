import type { AppAbility, AppAnswer, AppNotification, EvenKeelApp } from './bridge.js'

/** The desktop app this page is open in (`window.evenKeelApp`), when it can `ability`; `null` — a browser, or an app older than that. */
export function appThat(ability: AppAbility, app: EvenKeelApp | undefined): EvenKeelApp | null {
  return app?.can.includes(ability) === true ? app : null
}

interface PushStream {
  addEventListener(type: string, listener: (event: { data: string }) => void): void
}

const ENDPOINT = 'app:'

/** Opens the page's event stream; in the app the stream names it, and the hub sends the app's pushes there (`AppPushes`). */
export function appEvents<T extends PushStream>(app: EvenKeelApp | null, open: (url: string) => T): T {
  if (app === null) return open('/api/events')
  const stream = open(`/api/events?${new URLSearchParams({ app: app.device.endpoint.slice(ENDPOINT.length) })}`)
  stream.addEventListener('appPush', (event) => app.notify(JSON.parse(event.data) as AppNotification))
  return stream
}

export interface AnswerDeps {
  /** Whether the hub took it. */
  post: (path: string, body: object) => Promise<boolean>
  open: (path: string) => void
}

/** What the service worker does with a browser's notification (`web/public/sw.js`), for one the app showed. */
export async function answerNotification({ kind, action, notification }: AppAnswer, endpoint: string, deps: AnswerDeps): Promise<void> {
  const { tag, silent, act, path } = notification
  const dismissed = tag === null || silent ? null : deps.post('/api/notify/push/dismissed', { tag, endpoint })
  const chosen = kind === 'action' && action !== null && action !== 'open' && act !== null
  const taken = chosen ? await deps.post('/api/notify/act', { id: act.id, choice: action, via: act.via }) : false
  await dismissed
  if (kind !== 'dismiss' && !taken) deps.open(path)
}

const post = async (path: string, body: object): Promise<boolean> => {
  const response = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null)
  return response?.ok === true
}

export function followAnswers(app: EvenKeelApp | null): void {
  app?.onAnswer((answer) => void answerNotification(answer, app.device.endpoint, { post, open: (path) => location.assign(path) }))
}
