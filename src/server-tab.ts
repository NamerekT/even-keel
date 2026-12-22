import type { IncomingMessage, ServerResponse } from 'node:http'
import { encodeRecord, inputsOf, type RecordHead } from './browser/live.js'
import type { EventHub } from './events.js'
import { fail } from './notice/notice.js'
import { textOf } from './server-request.js'
import { readJsonBody, sendFailure, sendJson } from './server-response.js'
import type { TabWatches, WatchedTab } from './service/tab-watches.js'

export const TAB_WATCH = '/api/tab/watch'
export const TAB_INPUT = '/api/tab/input'
/** How often a still page's stream says it is alive; the page gives it up after two missed (`web/src/live/tab.ts`). */
export const TAB_PULSE_MS = 20_000
/** A pasted text of the longest kind `inputsOf` takes, every character of it escaped. */
const MAX_INPUT_BYTES = 2 * 1024 * 1024

export interface TabRoutes {
  /** Where the session's tab is; throws why it cannot be shown to one who writes in the session's chat. */
  place(sessionId: string, name: string): Promise<WatchedTab>
  watches: Pick<TabWatches, 'watch' | 'take'>
}

/** The page's end of a watched tab (BTN-2208, `docs/browser/live.md`): `false` — the request is not for it. */
export async function tabRoute(
  { tabs, hub }: { tabs?: TabRoutes; hub: Pick<EventHub, 'alongside'> },
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  device: string | undefined,
): Promise<boolean> {
  if (tabs === undefined) return false
  if (request.method === 'GET' && url.pathname === TAB_WATCH) await watchTab(tabs, hub, response, url.searchParams, device)
  else if (request.method === 'POST' && url.pathname === TAB_INPUT) await takeInput(tabs, request, response, device)
  else return false
  return true
}

async function watchTab(tabs: TabRoutes, hub: Pick<EventHub, 'alongside'>, response: ServerResponse, search: URLSearchParams, device: string | undefined): Promise<void> {
  const gone = new AbortController()
  let leave: (() => void) | undefined
  let pulse: NodeJS.Timeout | undefined
  // From before the opening: a device signed out while the tab opens gets no frame.
  const apart = hub.alongside(() => {
    gone.abort()
    if (response.headersSent) response.end()
  }, device)
  response.once('close', () => {
    gone.abort()
    apart()
    clearInterval(pulse)
    leave?.()
  })
  const send = (head: RecordHead, jpeg?: Uint8Array) => {
    if (!response.writableEnded && !response.destroyed) response.write(encodeRecord(head, jpeg))
  }
  try {
    const tab = await tabs.place(textOf(search.get('session'), 'session'), textOf(search.get('tab'), 'tab'))
    leave = await tabs.watches.watch(
      tab,
      {
        start: (id) => {
          response.writeHead(200, { 'content-type': 'application/octet-stream', 'cache-control': 'no-store, no-transform', 'x-accel-buffering': 'no' })
          response.socket?.setNoDelay(true)
          send({ watch: id })
          pulse = setInterval(() => send({}), TAB_PULSE_MS)
        },
        frame: (n, { info, jpeg }) => send({ n, info }, jpeg),
        end: (why) => {
          send({ end: why })
          response.end()
        },
      },
      { ...(device !== undefined && { device }), gone: gone.signal },
    )
    if (gone.signal.aborted) leave()
  } catch (error) {
    if (!response.headersSent && !response.destroyed) sendFailure(response, error)
    else response.destroy()
  }
}

async function takeInput(tabs: TabRoutes, request: IncomingMessage, response: ServerResponse, device: string | undefined): Promise<void> {
  try {
    const { watch, ack, input } = await readJsonBody(request, MAX_INPUT_BYTES)
    const id = textOf(watch, 'watch')
    const batch = input === undefined ? undefined : inputsOf(input)
    if (input !== undefined && batch === undefined) throw fail('request.required', { field: 'input' })
    if (ack !== undefined && typeof ack !== 'number') throw fail('request.required', { field: 'ack' })
    const taken = tabs.watches.take(id, device, { ...(ack !== undefined && { ack }), ...(batch !== undefined && { input: batch }) })
    sendJson(response, 200, taken ? {} : { gone: true })
  } catch (error) {
    sendFailure(response, error)
  }
}
