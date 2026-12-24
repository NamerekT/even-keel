import { randomUUID } from 'node:crypto'
import { WebSocket } from 'undici'
import type { ModelUsage } from '../../tally/src/classify.js'
import { fail, notice, noticeOf, type Notice } from '../notice/notice.js'
import { DICTATION_KEY } from '../secrets/catalog.js'
import type { Db } from '../storage/database.js'
import { LIVE_CHUNK_BYTES, LIVE_RATE, type LiveEvent } from './live-model.js'
import { envVariables, liveModeOf } from './modes.js'
import { keepSpend } from './spend.js'
import type { Dictation } from './transcribe.js'

export const LIVE_MODEL = 'gemini-transcribe-live-1'
/** The generation before, by the same protocol: it takes over once the main one refuses. */
export const FALLBACK_LIVE_MODEL = 'gemini-3.5-transcribe-live'
export const LIVE_MODELS = [LIVE_MODEL, FALLBACK_LIVE_MODEL]
const ADDRESS = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent'

/** Google ends a session at ten minutes; the dictation stops before it, with time for the last words. */
export const LIVE_LIMIT_MS = 9.5 * 60_000
const READY_MS = 8_000
/** After the stop: how long an open phrase has to become ready. */
const FINAL_WAIT_MS = 3_000
/** After the stop with no phrase open: a word said just before it still needs about 0.6 s to show. */
const QUIET_WAIT_MS = 1_000
/** The page sends sound all the time, silence too: without any it is gone, though its stream still stands. */
const IDLE_MS = 30_000
/** The free quota is counted by the minute. */
const QUOTA_PAUSE_MS = 60_000
const FAILURE_PAUSE_MS = 5 * 60_000
/** The sound of the open phrase kept for the next model, at the most. */
const HELD_CHUNKS = 600
/** A ready phrase comes after its pause: the sound just before it may already be the next phrase's first word. */
const TAIL_CHUNKS = 3
/** As long as the page's recording: one request. */
const RECORDED_CHUNKS = 1_200
const MAX_WORDS = 20
const MAX_WORD = 60

/** What a developer says and a speech model hears as something else ("work tree"); the page adds its project's name. */
const WORDS = [
  'Even Keel', 'Tally', 'Claude', 'Claude Code', 'Codex', 'OpenCode', 'Copilot', 'Gemini', 'worktree', 'pull request', 'merge', 'commit',
  'branch', 'rebase', 'push', 'dev', 'main', 'release', 'npm', 'typecheck', 'TypeScript', 'JavaScript', 'Python', 'React', 'Node.js', 'Vite',
  'WebSocket', 'API', 'JSON', 'backend', 'frontend', 'backlog', 'milestone', 'handoff', 'subagent', 'prompt', 'MCP', 'Docker', 'GitHub', 'GitLab', 'Linear', 'Jira',
]

export interface UpstreamHandlers {
  open(): void
  message(message: ServerMessage): void
  /** Once, however it ended. */
  close(code: number, reason: string): void
}

export interface Upstream {
  send(message: object): void
  close(): void
}

interface ServerMessage {
  setupComplete?: object
  goAway?: object
  serverContent?: { interimInputTranscription?: { text?: string }; inputTranscription?: { text?: string } }
  usageMetadata?: { promptTokenCount?: number; responseTokenCount?: number }
}

interface Options {
  env?: () => NodeJS.ProcessEnv
  log?: (line: string) => void
  connect?: (key: string, on: UpstreamHandlers) => Upstream
}

/** What the page says of a dictation as it starts. */
export interface LiveDetails {
  /** Names to expect besides `WORDS`: the project's. */
  words: readonly string[]
  /** For the server of recordings, when it takes over (`RecordingDetails`). */
  languages: readonly string[]
}

type Recorder = Pick<Dictation, 'available' | 'transcribe'>

/** The key of live dictation, if it is chosen and there is one. */
export function liveKey(env: NodeJS.ProcessEnv): string | undefined {
  const variables = envVariables(env)
  return liveModeOf(variables) === 'google' ? variables.value(DICTATION_KEY) : undefined
}

/**
 * Dictation whose words come as they are said (BTN-1532, `docs/web/session-panel/dictation.md`): the page's sound goes
 * through here to Gemini Transcribe Live, so the key never reaches the browser. A model that refuses gives way to the
 * next one, and both to a recording (`transcribe.ts`), each hearing what is not written yet.
 */
export class LiveDictations {
  private readonly sessions = new Map<string, { device: string | undefined; session: LiveSession }>()
  /** Until when a model is left out after a refusal, by the key and the model: a new key is tried at once. */
  private readonly refused = new Map<string, { until: number; why: Notice }>()

  constructor(private readonly db: () => Promise<Db> | Db, private readonly recorder: Recorder, private readonly options: Options = {}) {}

  /** Read on every call: the `.env` settings apply live. */
  available(): boolean {
    return liveKey(this.env()) !== undefined
  }

  /** Starts a dictation and gives the name its sound comes under; `tell` gets everything up to `end`. */
  open(details: LiveDetails, device: string | undefined, tell: (event: LiveEvent) => void): string {
    const key = liveKey(this.env())
    if (key === undefined) throw fail('dictation.off', {})
    const id = randomUUID()
    const session = new LiveSession({
      key,
      details,
      recorder: this.recorder,
      connect: this.options.connect ?? connectGoogle,
      refusal: (model) => {
        const found = this.refused.get(`${key} ${model}`)
        return found !== undefined && found.until > Date.now() ? found.why : undefined
      },
      refuse: (model, why, ms) => void this.refused.set(`${key} ${model}`, { until: Date.now() + ms, why }),
      tell: (event) => {
        if (event.type === 'end') this.sessions.delete(id)
        tell(event)
      },
      spend: (usage, at) => void this.spend(usage, at),
      log: (line) => this.log(line),
    })
    this.sessions.set(id, { device, session })
    session.start()
    return id
  }

  /** The next sound of the dictation, and its end; `false` — it is over or another device's. */
  feed(id: string, device: string | undefined, audio?: Buffer, stop = false): boolean {
    const found = this.sessions.get(id)
    if (found === undefined || found.device !== device) return false
    // A post after a stall carries many chunks; the session counts what it keeps by them.
    for (let at = 0; audio !== undefined && at < audio.length; at += LIVE_CHUNK_BYTES) found.session.hear(audio.subarray(at, at + LIVE_CHUNK_BYTES))
    if (stop) found.session.stop()
    return true
  }

  /** The page is gone: nobody waits for the last words. */
  close(id: string): void {
    const found = this.sessions.get(id)
    this.sessions.delete(id)
    found?.session.drop()
  }

  private async spend(usage: ModelUsage[], at: number): Promise<void> {
    if (usage.length === 0) return
    try {
      await keepSpend(await this.db(), usage, 'google', at)
    } catch (error) {
      this.log(`the spend is not written (${(error as Error).message})`)
    }
  }

  private env(): NodeJS.ProcessEnv {
    return (this.options.env ?? (() => process.env))()
  }

  private log(line: string): void {
    ;(this.options.log ?? console.log)(`dictation: ${line}`)
  }
}

interface SessionDeps {
  key: string
  details: LiveDetails
  recorder: Recorder
  connect: (key: string, on: UpstreamHandlers) => Upstream
  refusal(model: string): Notice | undefined
  refuse(model: string, why: Notice, ms: number): void
  tell(event: LiveEvent): void
  spend(usage: ModelUsage[], at: number): void
  log(line: string): void
}

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`
const msOf = (bytes: number): number => (bytes / LIVE_CHUNK_BYTES) * 100

class LiveSession {
  private upstream: Upstream | undefined
  private model = ''
  private ready = false
  /** A phrase is open: words of it are on the page, not ready yet. */
  private pending = false
  private stopped = false
  private over = false
  private recorded = false
  /** The sound no ready phrase covers yet; the model on the line has heard `sent` chunks of it. */
  private held: Buffer[] = []
  private sent = 0
  private why: Notice | undefined
  private wait: NodeJS.Timeout | undefined
  private idle: NodeJS.Timeout | undefined
  private limit: NodeJS.Timeout | undefined
  private readonly began = Date.now()
  private connectedAt = Date.now()
  private readyMs: number | undefined
  private stoppedAt: number | undefined
  private bytes = 0
  private chars = 0
  private readonly usage = new Map<string, { messages: number; input: number; output: number }>()

  constructor(private readonly deps: SessionDeps) {}

  start(): void {
    this.limit = setTimeout(() => this.reachLimit(), LIVE_LIMIT_MS)
    this.alive()
    this.connect()
  }

  hear(audio: Buffer): void {
    if (this.over || this.stopped) return
    this.alive()
    this.bytes += audio.length
    this.held.push(audio)
    if (this.recorded) {
      if (this.held.length >= RECORDED_CHUNKS) this.stopItself()
      return
    }
    this.flush()
    const extra = this.held.length - HELD_CHUNKS
    if (extra > 0) this.forget(extra)
  }

  stop(): void {
    if (this.stopped || this.over) return
    this.stopped = true
    this.stoppedAt = Date.now()
    clearTimeout(this.idle)
    if (this.recorded) void this.transcribe()
    else if (this.ready) this.finish()
  }

  private stopItself(): void {
    if (this.stopped || this.over) return
    this.deps.tell({ type: 'stopped' })
    this.stop()
  }

  /** Nobody listens any more. */
  drop(): void {
    if (!this.over) this.settle()
  }

  private connect(): void {
    const model = LIVE_MODELS.find((each) => this.deps.refusal(each) === undefined)
    if (model === undefined) return this.record(this.deps.refusal(FALLBACK_LIVE_MODEL)!)
    this.model = model
    this.ready = false
    this.pending = false
    this.sent = 0
    this.connectedAt = Date.now()
    // What a connection given up says later is nobody's.
    let mine = true
    const lose = (code: number, reason: string) => {
      if (!mine || this.over) return
      mine = false
      this.lost(code, reason)
    }
    const upstream = this.deps.connect(this.deps.key, {
      open: () => {
        if (mine && !this.over) upstream.send(setupOf(model, this.deps.details.words))
      },
      message: (message) => {
        if (mine && !this.over) this.take(message)
      },
      close: lose,
    })
    this.upstream = upstream
    this.wait = setTimeout(() => {
      lose(0, 'not ready in time')
    }, READY_MS)
  }

  private take(message: ServerMessage): void {
    this.count(message.usageMetadata)
    if (message.setupComplete !== undefined) {
      this.ready = true
      this.readyMs = Date.now() - this.connectedAt
      clearTimeout(this.wait)
      this.flush()
      if (this.stopped) this.finish()
    }
    const interim = message.serverContent?.interimInputTranscription
    const final = message.serverContent?.inputTranscription
    if (interim !== undefined) {
      if (this.stopped && !this.pending) this.waitFor(FINAL_WAIT_MS)
      this.pending = true
      this.deps.tell({ type: 'interim', text: interim.text ?? '' })
    }
    if (final !== undefined) {
      this.pending = false
      this.forget(Math.max(0, this.sent - TAIL_CHUNKS))
      this.write(final.text ?? '')
      if (this.stopped) return this.end()
    }
    if (message.goAway !== undefined) this.reachLimit()
  }

  private flush(): void {
    if (!this.ready) return
    for (; this.sent < this.held.length; this.sent++) {
      this.upstream!.send({ realtimeInput: { audio: { data: this.held[this.sent]!.toString('base64'), mimeType: `audio/pcm;rate=${LIVE_RATE}` } } })
    }
  }

  private forget(chunks: number): void {
    this.held.splice(0, chunks)
    this.sent = Math.max(0, this.sent - chunks)
  }

  private finish(): void {
    this.upstream!.send({ realtimeInput: { audioStreamEnd: true } })
    this.waitFor(this.pending ? FINAL_WAIT_MS : QUIET_WAIT_MS)
  }

  private waitFor(ms: number): void {
    clearTimeout(this.wait)
    this.wait = setTimeout(() => this.end(), ms)
  }

  private lost(code: number, reason: string): void {
    clearTimeout(this.wait)
    this.upstream?.close()
    if (this.stopped && this.ready && !this.pending) return this.end()
    const { why, pause } = refusalOf(reason)
    this.deps.log(`live, ${this.model} refused after ${seconds(Date.now() - this.connectedAt)}: ${code} ${reason}`.trimEnd())
    // The key is the same for both models.
    if (why.code === 'dictation.liveKey') return this.record(why)
    this.deps.refuse(this.model, why, pause)
    this.connect()
  }

  /** Neither model hears: the server of recordings gets the sound after the stop, or the dictation is over. */
  private record(why: Notice): void {
    this.upstream = undefined
    this.model = 'as a recording'
    if (!this.deps.recorder.available()) {
      this.why = why
      return this.end()
    }
    this.recorded = true
    this.deps.tell({ type: 'recorded', notice: why })
    if (this.stopped) void this.transcribe()
  }

  private async transcribe(): Promise<void> {
    clearTimeout(this.limit)
    if (this.held.length > 0) {
      const ms = msOf(this.held.reduce((sum, each) => sum + each.length, 0))
      try {
        const text = await this.deps.recorder.transcribe(wavOf(this.held).toString('base64'), 'audio/wav', { languages: this.deps.details.languages, ms })
        if (this.over) return
        if (text !== '') this.write(text)
      } catch (error) {
        if (this.over) return
        this.why = noticeOf(error)
      }
    }
    this.end()
  }

  private write(text: string): void {
    this.chars += text.length
    this.deps.tell({ type: 'final', text })
  }

  private reachLimit(): void {
    if (this.stopped || this.over) return
    this.why = notice('dictation.limit', {})
    this.stopItself()
  }

  private alive(): void {
    clearTimeout(this.idle)
    this.idle = setTimeout(() => this.stopItself(), IDLE_MS)
  }

  /** The API does not say whether the counts add up; its other sessions bill each message, so they are summed here. */
  private count(usage: ServerMessage['usageMetadata']): void {
    if (usage === undefined) return
    const sum = this.usage.get(this.model) ?? { messages: 0, input: 0, output: 0 }
    this.usage.set(this.model, { messages: sum.messages + 1, input: sum.input + (usage.promptTokenCount ?? 0), output: sum.output + (usage.responseTokenCount ?? 0) })
  }

  private end(): void {
    if (this.over) return
    this.settle()
    this.deps.tell({ type: 'end', ...(this.why === undefined ? {} : { notice: this.why }) })
  }

  private settle(): void {
    this.over = true
    clearTimeout(this.wait)
    clearTimeout(this.idle)
    clearTimeout(this.limit)
    this.upstream?.close()
    // One line a dictation, never its text.
    this.deps.log([
      'live',
      seconds(msOf(this.bytes)),
      this.model,
      ...(this.readyMs === undefined ? [] : [`ready in ${seconds(this.readyMs)}`]),
      ...(this.stoppedAt === undefined ? [] : [`last words in ${seconds(Date.now() - this.stoppedAt)}`]),
      ...[...this.usage].map(([model, { messages, input, output }]) => `${model} ${input}+${output} tokens in ${messages} messages`),
      `${this.chars} chars`,
    ].join(', '))
    this.deps.spend([...this.usage].map(([model, { input, output }]) => ({ model: `google-${model}`, input, output, cacheRead: 0, cacheWrite: 0 })), this.began)
  }
}

/** Without a mode: verbatim is the default, and `SMART` rewrites the text and obeys commands said in it. */
export function setupOf(model: string, words: readonly string[]): object {
  const own = words.map((word) => word.trim()).filter((word) => word !== '' && word.length <= MAX_WORD).slice(0, MAX_WORDS)
  return {
    setup: {
      model: `models/${model}`,
      generationConfig: { responseModalities: ['TEXT'] },
      inputAudioTranscription: { languageCodes: [], customVocabulary: [...new Set([...WORDS, ...own])] },
    },
  }
}

export function refusalOf(reason: string): { why: Notice; pause: number } {
  if (/quota|exhausted|rate limit/i.test(reason)) return { why: notice('dictation.liveQuota', {}), pause: QUOTA_PAUSE_MS }
  if (/api key|unauthenticated|permission/i.test(reason)) return { why: notice('dictation.liveKey', {}), pause: 0 }
  return { why: notice('dictation.liveFailed', {}), pause: FAILURE_PAUSE_MS }
}

/** The page's sound as a WAV file. */
export function wavOf(chunks: readonly Buffer[]): Buffer {
  const sound = Buffer.concat(chunks)
  const head = Buffer.alloc(44)
  head.write('RIFF', 0)
  head.writeUInt32LE(36 + sound.length, 4)
  head.write('WAVEfmt ', 8)
  head.writeUInt32LE(16, 16)
  head.writeUInt16LE(1, 20)
  head.writeUInt16LE(1, 22)
  head.writeUInt32LE(LIVE_RATE, 24)
  head.writeUInt32LE(LIVE_RATE * 2, 28)
  head.writeUInt16LE(2, 32)
  head.writeUInt16LE(16, 34)
  head.write('data', 36)
  head.writeUInt32LE(sound.length, 40)
  return Buffer.concat([head, sound])
}

/** `undici`'s own `WebSocket`: the browser's shape of it takes no headers, and the key must not stand in the address. */
export function connectGoogle(key: string, on: UpstreamHandlers): Upstream {
  const socket = new WebSocket(ADDRESS, { headers: { 'x-goog-api-key': key } })
  socket.binaryType = 'arraybuffer'
  let failure = ''
  socket.addEventListener('open', () => on.open())
  socket.addEventListener('message', ({ data }) => {
    let message: ServerMessage
    try {
      message = JSON.parse(typeof data === 'string' ? data : Buffer.from(data as ArrayBuffer).toString('utf8')) as ServerMessage
    } catch {
      return
    }
    on.message(message)
  })
  socket.addEventListener('error', (event) => {
    failure = event.message
  })
  socket.addEventListener('close', ({ code, reason }) => on.close(code, reason || failure))
  return {
    send: (message) => {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message))
    },
    close: () => socket.close(),
  }
}
