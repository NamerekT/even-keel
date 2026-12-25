import type { IncomingMessage, ServerResponse } from 'node:http'
import { LIVE_CHUNK_BYTES, LIVE_POST_CHUNKS, type LiveEvent } from './dictation/live-model.js'
import type { LiveDictations } from './dictation/live.js'
import type { DictationForm } from './dictation/modes.js'
import type { DictationSetup } from './dictation/setup.js'
import type { EventHub } from './events.js'
import { fail } from './notice/notice.js'
import { recordingDetailsOf, textOf } from './server-request.js'
import { readJsonBody, sendFailure, sendJson } from './server-response.js'

const LIVE_OPEN = '/api/dictation/live'
const LIVE_AUDIO = '/api/dictation/audio'
const MAX_OPEN_BYTES = 64 * 1024
const MAX_SOUND_BYTES = LIVE_POST_CHUNKS * LIVE_CHUNK_BYTES
const MAX_AUDIO_BYTES = Math.ceil(MAX_SOUND_BYTES / 3) * 4 + 1024

/** The gate reads a body before the route does. */
export const LIVE_BODY_LIMITS: Record<string, number> = { [LIVE_OPEN]: MAX_OPEN_BYTES, [LIVE_AUDIO]: MAX_AUDIO_BYTES }

export type LiveDictationRoutes = Pick<LiveDictations, 'open' | 'feed' | 'close'>
export type DictationSetupRoutes = Pick<DictationSetup, 'apply' | 'models'>

interface SetupDeps {
  dictationSetup?: DictationSetupRoutes
}

const wordOf = (raw: unknown): string => (typeof raw === 'string' ? raw : '')

/** Settings → Dictation (BTN-2379): a card checked and saved, and the models of a typed server. */
export const DICTATION_SETUP_QUERIES = {
  'dictation/setup': async ({ dictationSetup }: SetupDeps, body: Record<string, unknown>) => {
    if (dictationSetup === undefined) throw fail('dictation.off', {})
    return dictationSetup.apply(setupFormOf(body))
  },
  'dictation/models': async ({ dictationSetup }: SetupDeps, body: Record<string, unknown>) => ({
    models: (await dictationSetup?.models({ card: body.card === 'live' ? 'live' : 'recording', mode: body.mode === 'classifier' ? 'classifier' : 'own', url: wordOf(body.url), key: wordOf(body.key) })) ?? [],
  }),
}

export function setupFormOf(body: Record<string, unknown>): DictationForm {
  const { card, mode } = body
  const fields = { url: wordOf(body.url), key: wordOf(body.key), model: wordOf(body.model), force: body.force === true }
  if (card === 'live' && (mode === 'google' || mode === 'own' || mode === 'off')) return { card, mode, ...fields }
  if (card === 'recording' && (mode === 'classifier' || mode === 'own' || mode === 'off')) return { card, mode, ...fields }
  throw fail('request.required', { field: card === 'live' || card === 'recording' ? 'mode' : 'card' })
}

/**
 * The page's end of a live dictation (BTN-1532, `docs/web/session-panel/dictation.md`): `dictation/live` answers with a
 * stream of `LiveEvent` lines, `dictation/audio` takes its sound. `false` — the request is not for it.
 */
export async function liveDictationRoute(
  { dictationLive, hub }: { dictationLive?: LiveDictationRoutes; hub: Pick<EventHub, 'alongside'> },
  request: IncomingMessage,
  response: ServerResponse,
  path: string,
  device: string | undefined,
): Promise<boolean> {
  if (request.method !== 'POST' || (path !== LIVE_OPEN && path !== LIVE_AUDIO)) return false
  try {
    if (dictationLive === undefined) throw fail('dictation.off', {})
    if (path === LIVE_OPEN) await openLive(dictationLive, hub, request, response, device)
    else await takeSound(dictationLive, request, response, device)
  } catch (error) {
    if (!response.headersSent && !response.destroyed) sendFailure(response, error)
    else response.destroy()
  }
  return true
}

async function openLive(live: LiveDictationRoutes, hub: Pick<EventHub, 'alongside'>, request: IncomingMessage, response: ServerResponse, device: string | undefined): Promise<void> {
  const body = await readJsonBody(request, MAX_OPEN_BYTES)
  if (response.destroyed) return
  const words = Array.isArray(body.words) ? body.words.filter((word) => typeof word === 'string') : []
  // A refusal may come before the name does.
  const early: LiveEvent[] = []
  let tell = (event: LiveEvent): void => void early.push(event)
  const id = live.open({ words, languages: recordingDetailsOf(body).languages ?? [] }, device, (event) => tell(event))
  const apart = hub.alongside(() => response.end(), device)
  response.once('close', () => {
    apart()
    live.close(id)
  })
  response.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store, no-transform', 'x-accel-buffering': 'no' })
  response.socket?.setNoDelay(true)
  tell = (event) => {
    if (response.writableEnded || response.destroyed) return
    response.write(`${JSON.stringify(event)}\n`)
    if (event.type === 'end') response.end()
  }
  tell({ type: 'start', id })
  for (const event of early) tell(event)
}

async function takeSound(live: LiveDictationRoutes, request: IncomingMessage, response: ServerResponse, device: string | undefined): Promise<void> {
  const { id, audio, stop } = await readJsonBody(request, MAX_AUDIO_BYTES)
  const sound = audio === undefined ? undefined : Buffer.from(textOf(audio, 'audio'), 'base64')
  // Half a sample would turn the rest of the sound into noise.
  if (sound !== undefined && (sound.length % 2 !== 0 || sound.length > MAX_SOUND_BYTES)) throw fail('request.required', { field: 'audio' })
  sendJson(response, 200, live.feed(textOf(id, 'id'), device, sound, stop === true) ? {} : { gone: true })
}
