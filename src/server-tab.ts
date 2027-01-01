import type { DownloadAct, DownloadsAsk, DownloadsView } from './browser/download-list.js'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { mirrorCss, TAB_ASSET } from './browser/mirror-shape.js'
import type { SiteRow } from './browser/site-book.js'
import { dropAtOf, encodeRecord, inputsOf, type RecordHead } from './browser/live.js'
import type { EventHub } from './events.js'
import { TAB_FILE } from './guard.js'
import { fail } from './notice/notice.js'
import { textOf } from './server-request.js'
import { readerGone, readJsonBody, sendFailure, sendFile, sendJson } from './server-response.js'
import type { TabWatches, WatchedTab } from './service/tab-watches.js'
import type { TaskFile } from './tracker/source.js'

export const TAB_WATCH = '/api/tab/watch'
export const TAB_INPUT = '/api/tab/input'
/** How often a still page's stream says it is alive; the page gives it up after two missed (`web/src/live/tab.ts`). */
export const TAB_PULSE_MS = 20_000
export const TAB_CHOICE = '/api/tab/files'
export const TAB_DOWNLOAD = '/api/tab/download'
export const TAB_DOWNLOADS = '/api/tab/downloads'
export const TAB_DOWNLOAD_ACT = '/api/tab/download-act'
export const TAB_OPEN = '/api/tab/open'
export const TAB_CLOSE = '/api/tab/close'
export const TAB_ENGINE = '/api/tab/engine'
export const TAB_WARM = '/api/tab/warm'
export const TAB_SITES = '/api/tab/sites'
export const TAB_KEPT = '/api/tab/kept'
export const TAB_SIGN_OUT = '/api/tab/sign-out'
export const TAB_KEEP = '/api/tab/keep'
/** With more than this not yet taken by the page's connection its sound is dropped: late sound is noise. */
const SOUND_BEHIND_BYTES = 256 * 1024
/** A pasted text of the longest kind `inputsOf` takes, every character of it escaped. */
const MAX_INPUT_BYTES = 2 * 1024 * 1024
const MAX_JSON_BYTES = 64 * 1024

export interface TabRoutes {
  /** Where the session's tab is; throws why it cannot be shown to one who writes in the session's chat from this device. */
  place(sessionId: string, name: string, device: string | undefined): Promise<WatchedTab>
  watches: Pick<TabWatches, 'watch' | 'take' | 'upload' | 'choose' | 'asset'>
  /** The files the tabs of the session's chat have taken (BTN-2479, `docs/browser/files.md`), as the device may see them. */
  downloads(sessionId: string, device: string | undefined, ask: DownloadsAsk): Promise<DownloadsView>
  /** One of them; throws when it is gone or its computer is away. */
  download(sessionId: string, device: string | undefined, id: string, signal: AbortSignal): Promise<TaskFile & { name?: string }>
  /** Stops one on its way, or takes one that did not come again. */
  actDownload(sessionId: string, device: string | undefined, id: string, act: DownloadAct): Promise<void>
  /** Opens a page file of the session's folder in a tab of the session; the tab's name. */
  show(sessionId: string, file: string): Promise<string>
  /** Opens a tab for the person (BTN-2221): an empty `name` — a new one, no `url` — an empty one; `into` — in the desktop app the page is open in (BTN-2473); `file` — a page file of the session's folder instead of `url` (BTN-2566). The tab's name. */
  open(sessionId: string, name: string, url: string | null, into?: { app: string; device: string | undefined }, file?: string): Promise<string>
  /** Closes a tab of the session for the person (BTN-2390); one that is gone already is no failure. */
  close(sessionId: string, name: string): Promise<void>
  /** Brings the browser to the session's machine, in the background. */
  install(sessionId: string): Promise<void>
  /** Starts the browser of the session's project ahead of a file the person may open (BTN-2476), in the background. */
  warm(sessionId: string): Promise<void>
  /** The sites of the project's browser on the session's machine that keep something (BTN-2704), and the machine's name. */
  sites(sessionId: string): Promise<{ machine: string; sites: SiteRow[] }>
  /** Signs that browser out of `sites`; none named — of every site but the kept ones. */
  signOut(sessionId: string, sites?: string[]): Promise<void>
  /** The sites the session's project keeps signed in, of every machine and the desktop app. */
  kept(sessionId: string): Promise<string[]>
  keep(sessionId: string, site: string, keep: boolean): Promise<void>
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
  else if (request.method === 'GET' && url.pathname === TAB_ASSET) await giveAsset(tabs, response, url.searchParams)
  else if (request.method === 'POST' && url.pathname === TAB_INPUT) await takeInput(tabs, request, response, device)
  else if (request.method === 'POST' && url.pathname === TAB_FILE) await takeFile(tabs, request, response, url.searchParams, device)
  else if (request.method === 'POST' && url.pathname === TAB_CHOICE) await takeChoice(tabs, request, response, device)
  else if (request.method === 'GET' && url.pathname === TAB_DOWNLOAD) await giveDownload(tabs, response, url.searchParams, device)
  else if (request.method === 'GET' && url.pathname === TAB_DOWNLOADS) await giveDownloads(tabs, response, url.searchParams, device)
  else if (request.method === 'POST' && url.pathname === TAB_DOWNLOAD_ACT) await actDownload(tabs, request, response, device)
  else if (request.method === 'POST' && url.pathname === TAB_OPEN) await openTab(tabs, request, response, device)
  else if (request.method === 'POST' && url.pathname === TAB_CLOSE) await closeTab(tabs, request, response)
  else if (request.method === 'POST' && url.pathname === TAB_ENGINE) await askEngine(request, response, (session) => tabs.install(session))
  else if (request.method === 'POST' && url.pathname === TAB_WARM) await askEngine(request, response, (session) => tabs.warm(session))
  else if (request.method === 'GET' && url.pathname === TAB_SITES) await giveSites(response, url.searchParams, (session) => tabs.sites(session))
  else if (request.method === 'GET' && url.pathname === TAB_KEPT) await giveSites(response, url.searchParams, async (session) => ({ sites: await tabs.kept(session) }))
  else if (request.method === 'POST' && url.pathname === TAB_SIGN_OUT) await takeSignOut(tabs, request, response)
  else if (request.method === 'POST' && url.pathname === TAB_KEEP) await takeKeep(tabs, request, response)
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
    const tab = await tabs.place(textOf(search.get('session'), 'session'), textOf(search.get('tab'), 'tab'), device)
    leave = await tabs.watches.watch(
      tab,
      {
        start: (id, assets) => {
          response.writeHead(200, { 'content-type': 'application/octet-stream', 'cache-control': 'no-store, no-transform', 'x-accel-buffering': 'no' })
          response.socket?.setNoDelay(true)
          send({ watch: id, assets, ...(tab.app === true && { app: true }) })
          pulse = setInterval(() => send({}), TAB_PULSE_MS)
        },
        frame: (n, { info, jpeg }) => send({ n, info }, jpeg),
        video: (n, { info, body, ...video }) => send({ n, info, video }, body),
        sound: (packets) => void (response.writableLength > SOUND_BEHIND_BYTES || send({ sound: true }, packets)),
        mirror: (n, batch) => {
          if (batch === null) return send({ mirror: null })
          const { body, ...mirror } = batch
          send({ n, mirror }, body)
        },
        files: (files) => send({ files }),
        page: (page) => send({ page }),
        place: (place, jpeg) => send({ place }, jpeg),
        end: (why) => {
          send({ end: why })
          response.end()
        },
      },
      { ...(device !== undefined && { device }), gone: gone.signal, mirror: search.get('as') === 'mirror', ...(search.get('as') === 'video' && { density: densityOf(search.get('density')) }), ...darkOf(search.get('theme')) },
    )
    if (gone.signal.aborted) leave()
  } catch (error) {
    if (!response.headersSent && !response.destroyed) sendFailure(response, error)
    else response.destroy()
  }
}

/** The theme the page names; nothing for a page that names none. */
const darkOf = (theme: unknown): { dark?: boolean } => (theme === 'dark' || theme === 'light' ? { dark: theme === 'dark' } : {})

/** Pixels of the viewer's screen to one of the page; more than 2 nobody sees, and the video costs by the pixel. */
const densityOf = (asked: string | null): number => Math.min(Math.max(Number(asked) || 1, 1), 2)

async function takeInput(tabs: TabRoutes, request: IncomingMessage, response: ServerResponse, device: string | undefined): Promise<void> {
  try {
    const { watch, ack, drawn, shown, key, theme, sound, input } = await readJsonBody(request, MAX_INPUT_BYTES)
    const id = textOf(watch, 'watch')
    const batch = input === undefined ? undefined : inputsOf(input)
    if (input !== undefined && batch === undefined) throw fail('request.required', { field: 'input' })
    if (ack !== undefined && typeof ack !== 'number') throw fail('request.required', { field: 'ack' })
    if (drawn !== undefined && typeof drawn !== 'number') throw fail('request.required', { field: 'drawn' })
    if (shown !== undefined && typeof shown !== 'number') throw fail('request.required', { field: 'shown' })
    if (theme !== undefined && darkOf(theme).dark === undefined) throw fail('request.required', { field: 'theme' })
    if (sound !== undefined && typeof sound !== 'boolean') throw fail('request.required', { field: 'sound' })
    const taken = tabs.watches.take(id, device, { ...(ack !== undefined && { ack }), ...(drawn !== undefined && { drawn }), ...(shown !== undefined && { shown }), ...(key === true && { key }), ...(sound !== undefined && { sound }), ...darkOf(theme), ...(batch !== undefined && { input: batch }) })
    sendJson(response, 200, taken ? {} : { gone: true })
  } catch (error) {
    sendFailure(response, error)
  }
}

/**
 * A picture, a style sheet or a font of the mirrored page (BTN-2369, `docs/browser/mirror.md`). The mirror's frame has no
 * origin, so its requests bring no sign-in: the key of the watched tab stands for it. `d` — the page sees a dark system.
 */
async function giveAsset(tabs: TabRoutes, response: ServerResponse, search: URLSearchParams): Promise<void> {
  const [key, url, dark] = [search.get('k') ?? '', search.get('u') ?? '', search.get('d') ?? '']
  const found = await tabs.watches.asset(key, url).catch(() => undefined)
  if (response.destroyed) return
  if (found === undefined) return void response.writeHead(404, { 'cache-control': 'no-store' }).end()
  const style = found.type === 'text/css'
  const assetOf = (to: string) => `${TAB_ASSET}?${new URLSearchParams({ k: key, d: dark, u: to })}`
  const body = style ? Buffer.from(mirrorCss(Buffer.from(found.body).toString('utf8'), { base: url, dark: dark === '1', assetOf })) : found.body
  response.writeHead(200, {
    'content-type': style ? 'text/css; charset=utf-8' : found.type,
    'content-length': body.length,
    'cache-control': 'private, max-age=3600',
    'access-control-allow-origin': '*',
    // Opened by itself it is a drawing with no scripts, no network and no origin.
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox",
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
  })
  response.end(body)
}

/** One file of the person for the page's choice, its bytes the body itself: they go on to the tab's machine as they come. */
async function takeFile(tabs: TabRoutes, request: IncomingMessage, response: ServerResponse, search: URLSearchParams, device: string | undefined): Promise<void> {
  try {
    const size = Number(request.headers['content-length'] ?? Number.NaN)
    if (!Number.isSafeInteger(size)) throw fail('request.required', { field: 'content-length' })
    const file = { ask: textOf(search.get('ask'), 'ask'), name: textOf(search.get('name'), 'name'), size }
    // Left open when it is not read to its end: the page still gets the reason.
    const body = request.iterator({ destroyOnReturn: false }) as AsyncIterable<Uint8Array>
    sendJson(response, 200, { file: await tabs.watches.upload(textOf(search.get('watch'), 'watch'), device, file, body) })
  } catch (error) {
    if (!response.destroyed) sendFailure(response, error)
  }
}

async function takeChoice(tabs: TabRoutes, request: IncomingMessage, response: ServerResponse, device: string | undefined): Promise<void> {
  try {
    const { watch, ask, files, at } = await readJsonBody(request, MAX_JSON_BYTES)
    if (!Array.isArray(files) || !files.every((file) => typeof file === 'string')) throw fail('request.required', { field: 'files' })
    const place = at === undefined ? undefined : dropAtOf(at)
    if (at !== undefined && place === undefined) throw fail('request.required', { field: 'at' })
    await tabs.watches.choose(textOf(watch, 'watch'), device, textOf(ask, 'ask'), files as string[], place)
    sendJson(response, 200, {})
  } catch (error) {
    sendFailure(response, error)
  }
}

async function giveDownloads(tabs: TabRoutes, response: ServerResponse, search: URLSearchParams, device: string | undefined): Promise<void> {
  try {
    const number = (name: string) => Math.max(0, Math.trunc(Number(search.get(name)) || 0))
    const ask = { q: (search.get('q') ?? '').slice(0, 200), from: number('from'), count: number('count') }
    sendJson(response, 200, await tabs.downloads(textOf(search.get('session'), 'session'), device, ask))
  } catch (error) {
    sendFailure(response, error)
  }
}

async function actDownload(tabs: TabRoutes, request: IncomingMessage, response: ServerResponse, device: string | undefined): Promise<void> {
  try {
    const { session, id, act } = await readJsonBody(request, MAX_JSON_BYTES)
    if (act !== 'cancel' && act !== 'retry') throw fail('request.required', { field: 'act' })
    await tabs.actDownload(textOf(session, 'session'), device, textOf(id, 'id'), act)
    sendJson(response, 200, {})
  } catch (error) {
    sendFailure(response, error)
  }
}

async function giveDownload(tabs: TabRoutes, response: ServerResponse, search: URLSearchParams, device: string | undefined): Promise<void> {
  const gone = readerGone(response)
  let file: TaskFile
  try {
    file = await tabs.download(textOf(search.get('session'), 'session'), device, textOf(search.get('id'), 'id'), gone)
  } catch (error) {
    if (!gone.aborted) sendFailure(response, error)
    return
  }
  await sendFile(response, file)
}

/** `{session, file}` — a page file of the session's folder, in a tab of its own; `{session, tab?, url?, file?, app?}` — an address or that file in the tab, or an empty tab. */
async function openTab(tabs: TabRoutes, request: IncomingMessage, response: ServerResponse, device: string | undefined): Promise<void> {
  try {
    const { session, file, tab, url, app } = await readJsonBody(request, MAX_JSON_BYTES)
    const id = textOf(session, 'session')
    const path = file === undefined ? undefined : textOf(file, 'file')
    const name =
      path !== undefined && tab === undefined && app === undefined
        ? await tabs.show(id, path)
        : await tabs.open(id, tab === undefined ? '' : textOf(tab, 'tab'), url === undefined ? null : textOf(url, 'url'), app === undefined ? undefined : { app: textOf(app, 'app'), device }, ...(path === undefined ? [] : [path]))
    sendJson(response, 200, { tab: name })
  } catch (error) {
    sendFailure(response, error)
  }
}

async function closeTab(tabs: TabRoutes, request: IncomingMessage, response: ServerResponse): Promise<void> {
  try {
    const { session, tab } = await readJsonBody(request, MAX_JSON_BYTES)
    await tabs.close(textOf(session, 'session'), textOf(tab, 'tab'))
    sendJson(response, 200, {})
  } catch (error) {
    sendFailure(response, error)
  }
}

async function giveSites(response: ServerResponse, search: URLSearchParams, read: (sessionId: string) => Promise<object>): Promise<void> {
  try {
    sendJson(response, 200, await read(textOf(search.get('session'), 'session')))
  } catch (error) {
    sendFailure(response, error)
  }
}

async function takeSignOut(tabs: TabRoutes, request: IncomingMessage, response: ServerResponse): Promise<void> {
  try {
    const { session, sites } = await readJsonBody(request, MAX_JSON_BYTES)
    if (sites !== undefined && !(Array.isArray(sites) && sites.every((site) => typeof site === 'string'))) throw fail('request.required', { field: 'sites' })
    await tabs.signOut(textOf(session, 'session'), sites as string[] | undefined)
    sendJson(response, 200, {})
  } catch (error) {
    sendFailure(response, error)
  }
}

async function takeKeep(tabs: TabRoutes, request: IncomingMessage, response: ServerResponse): Promise<void> {
  try {
    const { session, site, keep } = await readJsonBody(request, MAX_JSON_BYTES)
    if (typeof keep !== 'boolean') throw fail('request.required', { field: 'keep' })
    await tabs.keep(textOf(session, 'session'), textOf(site, 'site'), keep)
    sendJson(response, 200, {})
  } catch (error) {
    sendFailure(response, error)
  }
}

async function askEngine(request: IncomingMessage, response: ServerResponse, ask: (sessionId: string) => Promise<void>): Promise<void> {
  try {
    await ask(textOf((await readJsonBody(request, MAX_JSON_BYTES)).session, 'session'))
    sendJson(response, 200, {})
  } catch (error) {
    sendFailure(response, error)
  }
}
