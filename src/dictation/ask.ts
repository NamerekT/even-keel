import { parseChatResponse, type ModelUsage } from '../../tally/src/classify.js'

/**
 * How an OpenAI-compatible server takes a recording (BTN-2379): a recogniser such as Whisper by
 * `/audio/transcriptions`, a chat model that hears by `/chat/completions`, its sound as OpenAI has it (`audio`) or as a
 * file, as LiteLLM passes it to Gemini.
 */
export type Way = 'transcriptions' | 'audio' | 'file'
/**
 * In this order while the way is not known: a chat model refuses `/audio/transcriptions`, but a model that hears nothing
 * may still answer a chat request with words of its own.
 */
export const WAYS: readonly Way[] = ['transcriptions', 'audio', 'file']
export const isWay = (value: string | undefined): value is Way => WAYS.includes(value as Way)

export interface SpeechServer {
  url: string
  /** Without one the request goes with no authorization: a server in the user's own network may ask for none. */
  key?: string
  model: string
  ways: readonly Way[]
}

export interface Recording {
  /** Base64. */
  audio: string
  /** A MIME type without its parameters. */
  format: string
  prompt: string
}

/** Why one attempt gave no text: nobody answered, an HTTP status, an answer that is not one, an answer without text. */
export type Refusal = { why: 'network'; detail: string } | { why: 'status'; status: number } | { why: 'invalid' } | { why: 'textless' }

export type Heard = { ok: true; way: Way; text: string; usage: ModelUsage[] } | { ok: false; refusals: Refusal[]; usage: ModelUsage[] }

interface AskOptions {
  request: typeof fetch
  signal: AbortSignal
  /** A text that shows the model did not hear the sound is refused, and the next way is tried. */
  accept?: (text: string) => boolean
}

/** What no other way would change: the server is silent, the key is not taken, the quota is used up. */
const FINAL_STATUSES = new Set([401, 403, 429])
export const isFinal = (refusal: Refusal): boolean => refusal.why === 'network' || (refusal.why === 'status' && FINAL_STATUSES.has(refusal.status))

export async function askSpeech(server: SpeechServer, recording: Recording, { request, signal, accept = () => true }: AskOptions): Promise<Heard> {
  const refusals: Refusal[] = []
  const usage: ModelUsage[] = []
  for (const way of server.ways) {
    const answer = await attempt(server, way, recording, request, signal)
    usage.push(...answer.usage)
    if (answer.text !== undefined && accept(answer.text)) return { ok: true, way, text: answer.text, usage }
    const refusal = answer.refusal ?? { why: 'textless' }
    refusals.push(refusal)
    if (isFinal(refusal)) break
  }
  return { ok: false, refusals, usage }
}

type Answer = { usage: ModelUsage[]; text?: string; refusal?: Refusal }

async function attempt(server: SpeechServer, way: Way, recording: Recording, request: typeof fetch, signal: AbortSignal): Promise<Answer> {
  const { path, headers, body } = way === 'transcriptions' ? formOf(server, recording) : chatOf(server, way, recording)
  let response: Response
  let text: string
  try {
    response = await request(`${server.url}${path}`, { method: 'POST', headers: { ...authorizationOf(server.key), ...headers }, body, signal })
    text = await response.text()
  } catch (error) {
    return { usage: [], refusal: { why: 'network', detail: (error as Error).message } }
  }
  if (!response.ok) return { usage: [], refusal: { why: 'status', status: response.status } }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { usage: [], refusal: { why: 'invalid' } }
  }
  if (typeof parsed !== 'object' || parsed === null || ((parsed as { error?: unknown }).error ?? null) !== null) return { usage: [], refusal: { why: 'invalid' } }
  return way === 'transcriptions' ? transcriptOf(parsed, server.model) : replyOf(parsed)
}

export const authorizationOf = (key: string | undefined): Record<string, string> => (key === undefined ? {} : { authorization: `Bearer ${key}` })

const EXTENSIONS: Record<string, string> = { mpeg: 'mp3' }
const kindOf = (format: string): string => {
  const kind = format.replace(/^audio\//, '')
  return EXTENSIONS[kind] ?? kind
}

function formOf({ model }: SpeechServer, { audio, format }: Recording) {
  const body = new FormData()
  // Whisper's servers tell the format by the file's name.
  body.append('file', new Blob([Buffer.from(audio, 'base64')], { type: format }), `recording.${kindOf(format)}`)
  body.append('model', model)
  body.append('response_format', 'json')
  return { path: '/audio/transcriptions', headers: {}, body }
}

function chatOf({ model }: SpeechServer, way: 'audio' | 'file', { audio, format, prompt }: Recording) {
  const sound =
    way === 'audio'
      ? { type: 'input_audio', input_audio: { data: audio, format: kindOf(format) } }
      : { type: 'file', file: { file_data: `data:${format};base64,${audio}` } }
  const body = JSON.stringify({ model, temperature: 0, messages: [{ role: 'system', content: prompt }, { role: 'user', content: [sound] }] })
  return { path: '/chat/completions', headers: { 'content-type': 'application/json' }, body }
}

function transcriptOf(parsed: object, model: string): Answer {
  const { text, usage } = parsed as { text?: unknown; usage?: { type?: unknown; input_tokens?: unknown; output_tokens?: unknown } }
  const count = (raw: unknown) => (typeof raw === 'number' && Number.isFinite(raw) ? raw : 0)
  // A recogniser billed by the second counts no tokens.
  const spent = usage?.type === 'tokens' ? [{ model, input: count(usage.input_tokens), output: count(usage.output_tokens), cacheRead: 0, cacheWrite: 0 }] : []
  return { usage: spent, ...(typeof text === 'string' ? { text: text.trim() } : {}) }
}

function replyOf(parsed: object): Answer {
  const { error: _, ...body } = parsed as { error?: unknown; choices?: { message?: { content?: unknown } }[] }
  const content = body.choices?.[0]?.message?.content
  // Usage is kept even for a recording without speech.
  const { usage } = parseChatResponse({ ...body, choices: [{ message: { content: 'usage' } }] })
  return { usage, ...(typeof content === 'string' ? { text: content.trim() } : {}) }
}
