import { randomUUID } from 'node:crypto'
import type { ModelUsage } from '../../tally/src/classify.js'
import { fail, notice, noticeOf, type Notice } from '../notice/notice.js'
import { DICTATION, DICTATION_KEY } from '../secrets/catalog.js'
import type { Db } from '../storage/database.js'
import { cleanDictated, DEFAULT_DICTATION_TEXT, type DictationText } from './clean.js'
import { vocabularyOf } from './words.js'
import { googleVoices, type ConnectGoogle } from './google.js'
import type { Line, LineEnd, Voice, Voices } from './live-line.js'
import { LIVE_CHUNK_BYTES, LIVE_RATE, type LiveEvent } from './live-model.js'
import { addressOf, envVariables, liveModeOf } from './modes.js'
import { isLiveWay, type LiveWay, type OwnOptions } from './own-line.js'
import { ownVoices, type LiveOwn } from './own-voices.js'
import { Rests } from './rests.js'
import { keepSpend } from './spend.js'
import type { Dictation } from './transcribe.js'

/** Google ends a session at ten minutes; the dictation stops before it, with time for the last words. */
export const LIVE_LIMIT_MS = 9.5 * 60_000
const READY_MS = 8_000
/** The page sends sound all the time, silence too: without any it is gone, though its stream still stands. */
const IDLE_MS = 30_000
/** The sound of the open phrase kept for the next model, at the most. */
const HELD_CHUNKS = 600
/** A ready phrase comes after its pause: the sound just before it may already be the next phrase's first word. */
const TAIL_CHUNKS = 3
/** As long as the page's recording: one request. */
const RECORDED_CHUNKS = 1_200

interface Options {
  env?: () => NodeJS.ProcessEnv
  log?: (line: string) => void
  /** The line to Google. */
  connect?: ConnectGoogle
  /** The lines to the user's own server. */
  own?: OwnOptions
  /** The words and replacements of Settings → Dictation, read at every press. */
  text?: () => DictationText
}

/** What the page says of a dictation as it starts. */
export interface LiveDetails {
  /** Names to expect besides the common ones (`vocabularyOf`): the project's. */
  words: readonly string[]
  /** For the user's own server, and for the server of recordings when it takes over (`RecordingDetails`). */
  languages: readonly string[]
}

type Recorder = Pick<Dictation, 'available' | 'transcribe'>

export type LiveTarget = { mode: 'google'; key: string } | ({ mode: 'own' } & LiveOwn)

/** Who writes the words as they are said, by the choice of Settings → Dictation, if it is filled in. */
export function liveTarget(env: NodeJS.ProcessEnv): LiveTarget | undefined {
  const variables = envVariables(env)
  const mode = liveModeOf(variables)
  if (mode === 'google') {
    const key = variables.value(DICTATION_KEY)
    return key === undefined ? undefined : { mode, key }
  }
  const url = variables.value(DICTATION.liveUrl)
  const model = variables.value(DICTATION.liveModel)
  if (mode === 'off' || url === undefined || model === undefined || !URL.canParse(url)) return undefined
  const key = variables.value(DICTATION.liveKey)
  const way = variables.value(DICTATION.liveWay)
  return { mode, url: addressOf(url), ...(key === undefined ? {} : { key }), model, ...(isLiveWay(way) ? { way } : {}) }
}

/**
 * Dictation whose words come as they are said (BTN-1532, BTN-2380, `docs/web/session-panel/dictation.md`): the page's
 * sound goes through here to Gemini Transcribe Live or to the user's own server, so the key never reaches the browser.
 * A model that refuses gives way to the next one, and the last to a recording (`transcribe.ts`), each hearing what is
 * not written yet.
 */
export class LiveDictations {
  private readonly sessions = new Map<string, { device: string | undefined; session: LiveSession }>()
  private readonly rests = new Rests()
  private readonly found = new Map<string, LiveWay>()

  constructor(private readonly db: () => Promise<Db> | Db, private readonly recorder: Recorder, private readonly options: Options = {}) {}

  /** Read on every call: the `.env` settings apply live. */
  available(): boolean {
    return liveTarget(this.env()) !== undefined
  }

  /** Starts a dictation and gives the name its sound comes under; `tell` gets everything up to `end`. */
  open(details: LiveDetails, device: string | undefined, tell: (event: LiveEvent) => void): string {
    const target = liveTarget(this.env())
    if (target === undefined) throw fail('dictation.off', {})
    const text = (this.options.text ?? (() => DEFAULT_DICTATION_TEXT))()
    const words = vocabularyOf(details.words, text.words)
    const voices = target.mode === 'google' ? googleVoices(target.key, words, this.rests, this.options.connect) : ownVoices(target, { ...details, words }, this.rests, this.found, this.options.own)
    const id = randomUUID()
    const session = new LiveSession({
      voices,
      languages: details.languages,
      clean: (said) => cleanDictated(said, text, details.languages),
      recorder: this.recorder,
      tell: (event) => {
        if (event.type === 'end') this.sessions.delete(id)
        tell(event)
      },
      spend: (usage, at) => void this.spend(usage, voices.spender, at),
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

  private async spend(usage: ModelUsage[], spender: string, at: number): Promise<void> {
    if (usage.length === 0) return
    try {
      await keepSpend(await this.db(), usage, spender, at)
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
  voices: Voices
  languages: readonly string[]
  /** What Even Keel does to a line's words; a recording's come clean already (`transcribe.ts`). */
  clean(text: string): string
  recorder: Recorder
  tell(event: LiveEvent): void
  spend(usage: ModelUsage[], at: number): void
  log(line: string): void
}

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`
const msOf = (bytes: number): number => (bytes / LIVE_CHUNK_BYTES) * 100

class LiveSession {
  private line: Line | undefined
  private voice: Voice | undefined
  private name = ''
  private ready = false
  /** A phrase is open: words of it are on the page, not ready yet. */
  private pending = false
  private stopped = false
  private over = false
  private recorded = false
  /**
   * The sound no ready phrase covers yet; the model on the line has heard `sent` chunks of it, and `before` chunks that
   * are written and gone.
   */
  private held: Buffer[] = []
  private sent = 0
  private before = 0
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
  private readonly usage = new Map<string, { account: string; messages: number; input: number; output: number }>()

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
    const voice = this.deps.voices.next()
    if ('none' in voice) return this.record(voice.none)
    this.voice = voice
    this.name = voice.name
    this.ready = false
    this.pending = false
    this.sent = 0
    this.before = 0
    this.connectedAt = Date.now()
    // What a connection given up says later is nobody's.
    let given = false
    const mine = () => !given && !this.over
    const lose = (end: LineEnd) => {
      if (!mine()) return
      given = true
      this.lost(voice, end)
    }
    this.line = voice.open({
      ready: () => mine() && this.begin(),
      interim: (text) => mine() && this.interim(text),
      final: (text, covers) => mine() && this.final(text, covers),
      usage: (input, output) => mine() && this.count(voice, input, output),
      leaving: () => mine() && this.reachLimit(),
      end: lose,
    })
    this.give = lose
    this.wait = setTimeout(() => lose({ why: 'failed', detail: '0 not ready in time' }), READY_MS)
  }

  /** Gives up the line in hand. */
  private give: (end: LineEnd) => void = () => {}

  private begin(): void {
    if (this.ready) return
    this.ready = true
    this.readyMs = Date.now() - this.connectedAt
    clearTimeout(this.wait)
    this.flush()
    if (this.stopped) this.finish()
  }

  private interim(text: string): void {
    if (this.stopped && !this.pending) this.waitFor(this.voice!.patience.finalMs)
    this.pending = true
    this.voice!.heard?.()
    this.deps.tell({ type: 'interim', text: this.deps.clean(text) })
  }

  private final(text: string, covers: number | undefined): void {
    this.pending = false
    this.voice!.heard?.()
    this.forget(Math.max(0, covers === undefined ? this.sent - TAIL_CHUNKS : covers - this.before))
    this.write(this.deps.clean(text))
    if (this.stopped && !this.line!.owes()) this.end()
  }

  private flush(): void {
    if (!this.ready) return
    // A line may break off on the sound itself.
    for (const line = this.line!; this.line === line && !this.recorded && !this.over && this.sent < this.held.length; ) line.hear(this.held[this.sent++]!)
  }

  private forget(chunks: number): void {
    this.held.splice(0, chunks)
    this.before += Math.min(chunks, this.sent)
    this.sent = Math.max(0, this.sent - chunks)
  }

  private finish(): void {
    this.line!.finish()
    const { finalMs, quietMs } = this.voice!.patience
    this.waitFor(this.pending || this.line!.owes() ? finalMs : quietMs)
  }

  private waitFor(ms: number): void {
    clearTimeout(this.wait)
    this.wait = setTimeout(() => {
      // Words on view stay as they are; sound that gave none yet goes to the recording.
      if (this.line!.owes() && !this.pending) this.give({ why: 'failed', detail: 'no last words in time' })
      else this.end()
    }, ms)
  }

  private lost(voice: Voice, end: LineEnd): void {
    clearTimeout(this.wait)
    const owes = this.pending || this.line?.owes() === true
    this.line?.close()
    if (this.stopped && this.ready && !owes) return this.end()
    this.deps.log(`live, ${voice.name} refused after ${seconds(Date.now() - this.connectedAt)}: ${end.detail}`)
    voice.refused(end)
    this.connect()
  }

  /** Nobody hears live any more: the server of recordings gets the sound after the stop, or the dictation is over. */
  private record(why: Notice): void {
    this.line = undefined
    this.name = 'as a recording'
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
        const text = await this.deps.recorder.transcribe(wavOf(this.held).toString('base64'), 'audio/wav', { languages: this.deps.languages, ms })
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

  /** Google does not say whether the counts add up; its other sessions bill each message, so they are summed here. */
  private count({ name, account }: Voice, input: number, output: number): void {
    const sum = this.usage.get(name) ?? { account, messages: 0, input: 0, output: 0 }
    this.usage.set(name, { account, messages: sum.messages + 1, input: sum.input + input, output: sum.output + output })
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
    this.line?.close()
    // One line a dictation, never its text.
    this.deps.log([
      'live',
      seconds(msOf(this.bytes)),
      this.name,
      ...(this.readyMs === undefined ? [] : [`ready in ${seconds(this.readyMs)}`]),
      ...(this.stoppedAt === undefined ? [] : [`last words in ${seconds(Date.now() - this.stoppedAt)}`]),
      ...[...this.usage].map(([name, { messages, input, output }]) => `${name} ${input}+${output} tokens in ${messages} messages`),
      `${this.chars} chars`,
    ].join(', '))
    this.deps.spend([...this.usage.values()].map(({ account, input, output }) => ({ model: account, input, output, cacheRead: 0, cacheWrite: 0 })), this.began)
  }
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
