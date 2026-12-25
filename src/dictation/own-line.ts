import { authorizationOf } from './ask.js'
import { connectSocket, vocabularyOf, type Line, type LineEnd, type LineHandlers, type LineTrouble, type Socket, type SocketHandlers } from './live-line.js'
import { askModels } from './models.js'
import { PauseFinder, Upsampler } from './sound.js'

/**
 * The dialects of the OpenAI realtime protocol (BTN-2380): OpenAI's own, LiteLLM's with the model in the address, and
 * vLLM's with events of its own.
 */
export type LiveWay = 'litellm' | 'openai' | 'vllm'
/**
 * In this order while the dialect is not known. LiteLLM goes before OpenAI: without a model in the address it would
 * quietly take a model of its own.
 */
export const LIVE_WAYS: readonly LiveWay[] = ['litellm', 'openai', 'vllm']
export const isLiveWay = (value: string | undefined): value is LiveWay => LIVE_WAYS.includes(value as LiveWay)

export interface LiveServer {
  /** The ordinary address, usually ending with `/v1`. */
  url: string
  key?: string
  model: string
}

/** What the page says of the speaker. */
export interface Hints {
  words: readonly string[]
  /** BCP 47 tags. */
  languages: readonly string[]
}

export type ConnectServer = (address: string, headers: Record<string, string>, on: SocketHandlers<ServerEvent>) => Socket

export interface OwnOptions {
  connect?: ConnectServer
  request?: typeof fetch
}

export interface ServerEvent {
  type?: string
  session?: unknown
  item_id?: string
  delta?: string
  /** OpenAI's ready phrase, and vLLM's. */
  transcript?: string
  text?: string
  usage?: { input_tokens?: unknown; output_tokens?: unknown; prompt_tokens?: unknown; completion_tokens?: unknown }
  /** vLLM writes the message itself here and its code beside it. */
  error?: { type?: string; code?: string | null; message?: string; param?: string | null; event_id?: string | null } | string
  code?: string
}

interface Dialect {
  open(): void
  take(event: ServerEvent): void
  hear(chunk: Buffer): void
  finish(): void
  owes(): boolean
}

interface Wire {
  server: LiveServer
  hints: Hints
  send(message: object): void
  on: LineHandlers
  end(end: LineEnd): void
}

const PROBE_MS = 3_000
/** After vLLM's ready phrase: it takes a new one only once it has cleared up after the last. */
const CLEARED_MS = 50
const MAX_LANGUAGES = 5
const HINTS = 'even-keel-hints'
const RATE = 24_000

export function addressOfWay({ url, model }: LiveServer, way: LiveWay): string {
  const address = new URL(`${url}/realtime`)
  address.protocol = address.protocol === 'https:' ? 'wss:' : 'ws:'
  if (way === 'litellm') address.searchParams.set('model', model)
  if (way !== 'vllm') address.searchParams.set('intent', 'transcription')
  return address.href
}

export function ownLine(server: LiveServer, way: LiveWay, hints: Hints, on: LineHandlers, { connect = connectSocket, request = fetch }: OwnOptions = {}): Line {
  let opened = false
  let over = false
  const end = (why: LineEnd) => {
    if (over) return
    over = true
    socket.close()
    on.end(why)
  }
  const wire: Wire = { server, hints, on, end, send: (message) => !over && socket.send(message) }
  const dialect = way === 'vllm' ? vllm(wire) : realtime(wire)
  const socket = connect(addressOfWay(server, way), authorizationOf(server.key), {
    open: () => {
      opened = true
      if (!over) dialect.open()
    },
    message: (event) => {
      if (!over) dialect.take(event)
    },
    close: (code, reason) => {
      const detail = `${way}, ${code} ${reason}`.trimEnd()
      if (opened) end({ why: troubleOf(reason) ?? 'failed', detail })
      else if (!over) void unopened(server, request).then((why) => end({ why, detail }))
    },
  })
  return {
    hear: (chunk) => dialect.hear(chunk),
    finish: () => dialect.finish(),
    owes: () => dialect.owes(),
    close: () => {
      over = true
      socket.close()
    },
  }
}

/** A refused handshake shows no status, and many servers answer a wrong key and a missing route alike: `/models` tells. */
async function unopened(server: LiveServer, request: typeof fetch): Promise<LineTrouble> {
  const { status, models } = await askModels(server, request, PROBE_MS)
  if (status === undefined) return 'silent'
  if (status === 401 || status === 403) return 'key'
  if (status === 429) return 'quota'
  if (status >= 500) return 'failed'
  return models === undefined ? 'address' : 'model'
}

function troubleOf(text: string): LineTrouble | undefined {
  if (/quota|exhausted|rate.?limit|billing/i.test(text)) return 'quota'
  if (/api.?key|unauthenticated|unauthorized|authentication|permission/i.test(text)) return 'key'
  return undefined
}

function errorOf({ error, code }: ServerEvent): LineEnd {
  const parts = typeof error === 'object' ? [error.type, error.code, error.message] : [code, error]
  const detail = parts.filter(Boolean).join(' ').replace(/\s+/g, ' ').slice(0, 300)
  return { why: troubleOf(detail) ?? (/server_error|processing_error|internal/i.test(detail) ? 'failed' : 'model'), detail }
}

const countOf = (raw: unknown): number => (typeof raw === 'number' && Number.isFinite(raw) ? raw : 0)
const append = (sound: Buffer) => ({ type: 'input_audio_buffer.append', audio: sound.toString('base64') })

/** OpenAI's transcription session, and LiteLLM's that passes it on. The ends of phrases are ours: its live model finds none. */
function realtime({ server, hints, send, on, end }: Wire): Dialect {
  const upsampler = new Upsampler()
  const pauses = new PauseFinder()
  /** The phrases not written yet, in the order they were said: a later one may be ready first. */
  const items = new Map<string, { text: string; done: boolean }>()
  const written = new Set<string>()
  /** What was heard up to the end of each phrase sent and not written yet. */
  const marks: number[] = []
  let heard = 0
  let unsent = false
  let committed = false
  let hinted = false

  const session = (transcription: object) => ({
    type: 'transcription',
    audio: { input: { format: { type: 'audio/pcm', rate: RATE }, transcription: { model: server.model, ...transcription }, turn_detection: null } },
  })
  const commit = () => {
    committed = true
    unsent = false
    marks.push(heard)
    pauses.next()
    send({ type: 'input_audio_buffer.commit' })
  }
  const itemOf = (id: string) => {
    const item = items.get(id) ?? { text: '', done: false }
    if (!written.has(id)) items.set(id, item)
    return item
  }
  const show = () => {
    const words = [...items.values()].map(({ text }) => text.trim()).filter((text) => text !== '').join(' ')
    if (words !== '') on.interim(words)
  }
  const settle = () => {
    for (const [id, { text, done }] of items) {
      if (!done) break
      items.delete(id)
      written.add(id)
      on.final(text.trim(), marks.shift())
    }
    show()
  }

  return {
    open: () => send({ type: 'session.update', session: session({}) }),
    take: (event) => {
      // A provider behind LiteLLM may give its phrases no name: then one is open at a time.
      const id = event.item_id ?? `unnamed-${written.size}`
      switch (event.type) {
        case 'session.created':
        case 'transcription_session.created':
          if (!event.session) return end({ why: 'model', detail: 'another dialect' })
          return on.ready()
        case 'session.updated':
        case 'transcription_session.updated':
          on.ready()
          if (hinted) return
          hinted = true
          // Apart from the model, so that a server that knows no hints refuses only them.
          return send({ type: 'session.update', event_id: HINTS, session: session({ keywords: keywordsOf(hints.words), ...languagesOf(hints.languages) }) })
        case 'input_audio_buffer.committed':
          return void itemOf(id)
        case 'conversation.item.input_audio_transcription.delta': {
          if (written.has(id)) return
          itemOf(id).text += event.delta ?? ''
          // The model hears words where the loudness shows none.
          pauses.spoke = true
          return show()
        }
        case 'conversation.item.input_audio_transcription.completed': {
          if (written.has(id)) return
          if (event.usage !== undefined) on.usage(countOf(event.usage.input_tokens), countOf(event.usage.output_tokens))
          Object.assign(itemOf(id), { text: event.transcript ?? '', done: true })
          return settle()
        }
        case 'conversation.item.input_audio_transcription.failed':
          return end(errorOf(event))
        case 'error': {
          const error = typeof event.error === 'object' ? event.error : undefined
          if (error?.event_id === HINTS || /keywords|languages/i.test(`${error?.param} ${error?.message}`)) return
          // Nothing but silence was sent as a phrase.
          if (error?.code === 'input_audio_buffer_commit_empty') return void marks.pop()
          return end(errorOf(event))
        }
      }
    },
    hear: (chunk) => {
      heard++
      unsent = true
      send(append(upsampler.take(chunk)))
      if (pauses.hear(chunk)) commit()
    },
    finish: () => {
      // A voice too quiet for the pauses is still sent once.
      if (unsent && (pauses.spoke || !committed || items.size > marks.length)) commit()
    },
    owes: () => marks.length > 0 || items.size > 0,
  }
}

/** Each on one line and without angle brackets, or OpenAI refuses them all. */
const keywordsOf = (words: readonly string[]): string[] => vocabularyOf(words).filter((word) => !/[<>\r\n]/.test(word))

function languagesOf(tags: readonly string[]): { languages?: string[] } {
  const codes = [...tags, 'en'].map((tag) => tag.split('-')[0]!.toLowerCase()).filter((code) => /^[a-z]{2}$/.test(code))
  return tags.length === 0 ? {} : { languages: [...new Set(codes)].slice(0, MAX_LANGUAGES) }
}

/**
 * vLLM's own events: one phrase at a time, begun by a `commit` and ended by a final one. It throws away the sound that
 * comes between the end of a phrase and its ready text, so that sound waits here.
 */
function vllm({ server, send, on, end }: Wire): Dialect {
  const pauses = new PauseFinder()
  const waiting: Buffer[] = []
  let phase: 'idle' | 'hearing' | 'ending' | 'clearing' = 'idle'
  let text = ''
  let heard = 0
  let mark = 0
  let finishing = false

  const give = (chunk: Buffer) => {
    if (phase === 'idle') {
      phase = 'hearing'
      text = ''
      send({ type: 'input_audio_buffer.commit' })
    }
    heard++
    send(append(chunk))
    if (pauses.hear(chunk)) finishPhrase()
  }
  const finishPhrase = () => {
    phase = 'ending'
    mark = heard
    pauses.next()
    send({ type: 'input_audio_buffer.commit', final: true })
  }
  const finishLast = () => {
    if (phase === 'hearing') finishPhrase()
  }
  const flush = () => {
    while (waiting.length > 0 && (phase === 'idle' || phase === 'hearing')) give(waiting.shift()!)
    if (finishing && waiting.length === 0) finishLast()
  }

  return {
    open: () => {},
    take: (event) => {
      switch (event.type) {
        case 'session.created':
          if (event.session) return end({ why: 'model', detail: 'another dialect' })
          send({ type: 'session.update', model: server.model })
          return on.ready()
        case 'transcription.delta':
          text += event.delta ?? ''
          if (text.trim() === '') return
          pauses.spoke ||= phase === 'hearing'
          return on.interim(text.trim())
        case 'transcription.done':
          if (event.usage !== undefined) on.usage(countOf(event.usage.prompt_tokens), countOf(event.usage.completion_tokens))
          phase = 'clearing'
          setTimeout(() => {
            phase = 'idle'
            flush()
          }, CLEARED_MS)
          return on.final((event.text ?? text).trim(), mark)
        case 'error':
          return end(errorOf(event))
      }
    },
    hear: (chunk) => {
      waiting.push(chunk)
      flush()
    },
    finish: () => {
      finishing = true
      flush()
    },
    owes: () => phase === 'hearing' || phase === 'ending' || waiting.length > 0,
  }
}
