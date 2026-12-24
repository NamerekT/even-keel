import { LIVE_POST_CHUNKS, type LiveEvent } from '../../../src/dictation/live-model.js'
import { noticeOf, type Notice } from '../../../src/notice/notice.js'
import { answerFailure, noAnswer, reach } from './answer.js'
import { openMicrophone } from './microphone.js'

const POST_MS = 10_000
/** The service said the dictation is over: how long its last line may still be on the way. */
const GONE_MS = 3_000
/** After the stop: longer than the last words may take, LiteLLM's included (`REQUEST_TIMEOUT_MS`). */
const LAST_WORDS_MS = 100_000

export interface LiveTalkOptions {
  /** Names to expect: the project's. */
  words: string[]
  languages: string[]
  /** Every event but `start`; `end` comes once, whatever happens, unless the page closed it. */
  onEvent: (event: Exclude<LiveEvent, { type: 'start' }>) => void
  send?: typeof fetch
}

export interface LiveTalk {
  hear(sound: Uint8Array<ArrayBuffer>): void
  /** The sound is over: the last words come, then `end`. */
  stop(): void
  /** Nobody waits for the rest. */
  close(): void
}

/** One live dictation with the service (BTN-1532, `docs/web/session-panel/dictation.md`): the sound out, the words in. */
export function openDictation({ words, languages, onEvent, send = fetch }: LiveTalkOptions): LiveTalk {
  const line = new AbortController()
  let id: string | undefined
  let queue: Uint8Array[] = []
  let stopping = false
  let told = false
  let posting = false
  let over = false
  let watch: ReturnType<typeof setTimeout> | undefined

  const leave = () => {
    over = true
    clearTimeout(watch)
    line.abort()
  }
  const end = (notice?: Notice) => {
    if (over) return
    leave()
    onEvent({ type: 'end', ...(notice !== undefined && { notice }) })
  }
  const lose = (error: unknown) => end(noticeOf(error instanceof DOMException ? noAnswer(error) : error))
  const endIn = (ms: number) => {
    clearTimeout(watch)
    watch = setTimeout(() => end(noAnswer().notice), ms)
  }

  const post = async (path: string, body: object, signal: AbortSignal): Promise<Response> => {
    const response = await reach(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal }, send)
    if (!response.ok) throw answerFailure(path, response.status, await response.json().catch(() => null))
    return response
  }
  /** One post at a time keeps the order; what is said meanwhile goes with the next one. */
  const pump = async () => {
    if (posting || id === undefined) return
    posting = true
    try {
      while (!over && !told && (queue.length > 0 || stopping)) {
        const sound = queue.splice(0, LIVE_POST_CHUNKS)
        const last = stopping && queue.length === 0
        const response = await post('/api/dictation/audio', { id, ...(sound.length > 0 && { audio: base64Of(sound) }), ...(last && { stop: true }) }, AbortSignal.any([line.signal, AbortSignal.timeout(POST_MS)]))
        const { gone } = (await response.json()) as { gone?: boolean }
        if (over || (gone !== true && !last)) continue
        told = true
        queue = []
        if (gone === true) endIn(GONE_MS)
      }
    } catch (error) {
      lose(error)
    } finally {
      posting = false
    }
  }

  const take = (event: LiveEvent) => {
    if (over) return
    if (event.type === 'start') {
      id = event.id
      void pump()
    } else if (event.type === 'end') end(event.notice)
    else onEvent(event)
  }
  const listen = async () => {
    const { body } = await post('/api/dictation/live', { words, languages }, line.signal)
    const reader = body!.getReader()
    const decoder = new TextDecoder()
    let rest = ''
    for (;;) {
      const { done, value } = await reader.read()
      if (done) throw noAnswer()
      const lines = (rest + decoder.decode(value, { stream: true })).split('\n')
      rest = lines.pop()!
      for (const each of lines) take(JSON.parse(each) as LiveEvent)
    }
  }
  // A stream that breaks off is a `TypeError` of the reader, not of `fetch`.
  listen().catch((error: unknown) => lose(error instanceof TypeError ? noAnswer(error) : error))

  return {
    hear: (sound) => {
      if (over || stopping || told) return
      queue.push(sound)
      void pump()
    },
    stop: () => {
      if (over || stopping) return
      stopping = true
      endIn(LAST_WORDS_MS)
      void pump()
    },
    close: leave,
  }
}

function base64Of(sound: readonly Uint8Array[]): string {
  let binary = ''
  for (const chunk of sound) binary += String.fromCharCode(...chunk)
  return btoa(binary)
}

/** The ways of a live dictation; `dev:fake` and the tests put their own here. */
export const dictationWays = { microphone: openMicrophone, open: openDictation }
