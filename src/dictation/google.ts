import { notice, type Notice } from '../notice/notice.js'
import { connectSocket, LOST, vocabularyOf, type Line, type LineEnd, type LineHandlers, type LineTrouble, type Socket, type SocketHandlers, type Voices } from './live-line.js'
import { LIVE_RATE } from './live-model.js'
import type { Rests } from './rests.js'

export const LIVE_MODEL = 'gemini-transcribe-live-1'
/** The generation before, by the same protocol: it takes over once the main one refuses. */
export const FALLBACK_LIVE_MODEL = 'gemini-3.5-transcribe-live'
export const LIVE_MODELS = [LIVE_MODEL, FALLBACK_LIVE_MODEL]
const ADDRESS = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent'
/** A word said just before the stop still needs about 0.6 s to show. */
const PATIENCE = { finalMs: 3_000, quietMs: 1_000 }
/** The free quota is counted by the minute. */
const QUOTA_PAUSE_MS = 60_000
const FAILURE_PAUSE_MS = 5 * 60_000

interface ServerMessage {
  setupComplete?: object
  goAway?: object
  serverContent?: { interimInputTranscription?: { text?: string }; inputTranscription?: { text?: string } }
  usageMetadata?: { promptTokenCount?: number; responseTokenCount?: number }
}

export type Upstream = Socket
export type UpstreamHandlers = SocketHandlers<ServerMessage>
export type ConnectGoogle = (key: string, on: UpstreamHandlers) => Upstream

export const connectGoogle: ConnectGoogle = (key, on) => connectSocket(ADDRESS, { 'x-goog-api-key': key }, on)

export function googleLine(key: string, model: string, words: readonly string[], on: LineHandlers, connect: ConnectGoogle = connectGoogle): Line {
  const upstream = connect(key, {
    open: () => upstream.send(setupOf(model, words)),
    message: ({ setupComplete, serverContent, goAway, usageMetadata }) => {
      if (usageMetadata !== undefined) on.usage(usageMetadata.promptTokenCount ?? 0, usageMetadata.responseTokenCount ?? 0)
      if (setupComplete !== undefined) on.ready()
      const interim = serverContent?.interimInputTranscription
      const final = serverContent?.inputTranscription
      if (interim !== undefined) on.interim(interim.text ?? '')
      if (final !== undefined) on.final(final.text ?? '')
      if (goAway !== undefined) on.leaving()
    },
    close: (code, reason) => on.end({ why: troubleOf(code, reason), detail: `${code} ${reason}`.trimEnd() }),
  })
  return {
    hear: (chunk) => upstream.send({ realtimeInput: { audio: { data: chunk.toString('base64'), mimeType: `audio/pcm;rate=${LIVE_RATE}` } } }),
    finish: () => upstream.send({ realtimeInput: { audioStreamEnd: true } }),
    owes: () => false,
    close: () => upstream.close(),
  }
}

/** Without a mode: verbatim is the default, and `SMART` rewrites the text and obeys commands said in it. */
export function setupOf(model: string, words: readonly string[]): object {
  return {
    setup: {
      model: `models/${model}`,
      generationConfig: { responseModalities: ['TEXT'] },
      inputAudioTranscription: { languageCodes: [], customVocabulary: vocabularyOf(words) },
    },
  }
}

function troubleOf(code: number, reason: string): LineTrouble {
  if (/quota|exhausted|rate limit/i.test(reason)) return 'quota'
  if (/api key|unauthenticated|permission/i.test(reason)) return 'key'
  return code === LOST ? 'silent' : 'failed'
}

function noticeOfEnd({ why }: LineEnd): Notice {
  if (why === 'quota') return notice('dictation.liveQuota', {})
  return why === 'key' ? notice('dictation.liveKey', {}) : notice('dictation.liveFailed', {})
}

export function googleVoices(key: string, words: readonly string[], rests: Rests, connect?: ConnectGoogle): Voices {
  const restOf = (model: string) => `${key} ${model}`
  // The key is the same for both models.
  let refusedKey: Notice | undefined
  return {
    spender: 'google',
    next: () => {
      if (refusedKey !== undefined) return { none: refusedKey }
      const model = LIVE_MODELS.find((each) => rests.why(restOf(each)) === undefined)
      if (model === undefined) return { none: rests.why(restOf(FALLBACK_LIVE_MODEL))! }
      return {
        name: model,
        account: `google-${model}`,
        patience: PATIENCE,
        open: (on) => googleLine(key, model, words, on, connect),
        refused: (end) => {
          if (end.why === 'key') refusedKey = noticeOfEnd(end)
          else rests.rest(restOf(model), noticeOfEnd(end), end.why === 'quota' ? QUOTA_PAUSE_MS : FAILURE_PAUSE_MS)
        },
      }
    },
  }
}
