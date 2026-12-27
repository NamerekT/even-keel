import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readTranslationSpend } from '../badge/translate.js'
import { fail } from '../notice/notice.js'
import type { Db } from '../storage/database.js'
import type { DictationText } from './clean.js'
import { memoryDatabase } from '../storage/memory.js'
import type { LiveEvent } from './live-model.js'
import { FALLBACK_LIVE_MODEL, LIVE_MODEL, type Upstream, type UpstreamHandlers } from './google.js'
import { LIVE_LIMIT_MS, LiveDictations, wavOf } from './live.js'
import type { RecordingDetails } from './transcribe.js'

/** A connection to Google as the test drives it. */
class FakeUpstream implements Upstream {
  sent: Record<string, any>[] = []
  closed = false
  constructor(readonly key: string, readonly on: UpstreamHandlers) {}
  send(message: object): void {
    this.sent.push(message as Record<string, any>)
  }
  close(): void {
    this.closed = true
  }
  get model(): string {
    return this.sent[0]!.setup.model
  }
  /** The audio it got, as text: the tests' chunks are words. */
  get heard(): string[] {
    return this.sent.filter((each) => each.realtimeInput?.audio).map((each) => Buffer.from(each.realtimeInput.audio.data, 'base64').toString().trim())
  }
  get ended(): boolean {
    return this.sent.some((each) => each.realtimeInput?.audioStreamEnd === true)
  }
  ready(): this {
    this.on.open()
    this.on.message({ setupComplete: {} })
    return this
  }
  interim(text: string): void {
    this.on.message({ serverContent: { interimInputTranscription: { text } } })
  }
  final(text: string): void {
    this.on.message({ serverContent: { inputTranscription: { text } } })
  }
}

const KEY = { EVEN_KEEL_DICTATION_KEY: 'fake-key' }
/** 100 ms of sound with a word in it. */
const sound = (word: string) => Buffer.from(word.padEnd(3200))

function bench(options: { text?: () => DictationText; env?: NodeJS.ProcessEnv;transcribe?: (audio: string, type: string, details?: RecordingDetails) => Promise<string>; litellm?: boolean; db?: () => Promise<Db> } = {}) {
  const upstreams: FakeUpstream[] = []
  const lines: string[] = []
  const env = options.env ?? { ...KEY }
  const live = new LiveDictations(options.db ?? (() => Promise.reject(new Error('no database here'))), { available: () => options.litellm ?? false, transcribe: options.transcribe ?? (async () => '') }, {
    env: () => env,
    text: options.text,
    log: (line) => lines.push(line),
    connect: (key, on) => {
      const upstream = new FakeUpstream(key, on)
      upstreams.push(upstream)
      return upstream
    },
  })
  const start = (words: string[] = []) => {
    const events: LiveEvent[] = []
    const id = live.open({ words, languages: ['ru'] }, undefined, (event) => events.push(event))
    return { id, events, say: (...said: string[]) => said.forEach((word) => live.feed(id, undefined, sound(word))), stop: () => live.feed(id, undefined, undefined, true) }
  }
  return { live, upstreams, lines, env, start }
}

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

describe('live dictation', () => {
  it('gives the person\'s words to the model and cleans the open and the ready phrase alike, read at the press (BTN-2565)', () => {
    let text: DictationText = { words: ['Acme'], fixes: [['opencart', 'OpenCode']], fillers: true }
    const { start, upstreams } = bench({ text: () => text })
    const first = start()
    upstreams[0]!.ready()
    expect(upstreams[0]!.sent[0]!.setup.inputAudioTranscription.customVocabulary).toContain('Acme')
    text = { words: [], fixes: [], fillers: false }
    upstreams[0]!.interim('Э-э, запусти OpenCart')
    upstreams[0]!.final('Э-э, запусти OpenCart 2.')
    expect(first.events).toEqual(expect.arrayContaining([{ type: 'interim', text: 'Запусти OpenCode' }, { type: 'final', text: 'Запусти OpenCode 2.' }]))
  })

  it('is available only with a Google key, read live, and refuses without one', () => {
    const { live, env } = bench({ env: {} })
    expect(live.available()).toBe(false)
    expect(() => live.open({ words: [], languages: [] }, undefined, () => {})).toThrow()
    env.EVEN_KEEL_DICTATION_KEY = 'fake-key'
    expect(live.available()).toBe(true)
  })

  it('sets the model up with the common words and the page\'s own, and sends what was said before it was ready', () => {
    const { start, upstreams } = bench()
    const { say } = start(['Demo Shop'])
    say('one', 'two')
    const upstream = upstreams[0]!
    expect(upstream.sent).toEqual([])
    upstream.ready()
    expect(upstream.key).toBe('fake-key')
    expect(upstream.model).toBe(`models/${LIVE_MODEL}`)
    expect(upstream.sent[0]!.setup.inputAudioTranscription.customVocabulary).toEqual(expect.arrayContaining(['worktree', 'Demo Shop']))
    say('three')
    expect(upstream.heard).toEqual(['one', 'two', 'three'])
  })

  it('passes the open phrase whole each time and the ready one once', () => {
    const { start, upstreams } = bench()
    const { events } = start()
    upstreams[0]!.ready()
    upstreams[0]!.interim('Run')
    upstreams[0]!.interim('Run the tests')
    upstreams[0]!.final('Run the tests.')
    expect(events).toEqual([{ type: 'interim', text: 'Run' }, { type: 'interim', text: 'Run the tests' }, { type: 'final', text: 'Run the tests.' }])
  })

  it('ends with the ready phrase after a stop, and not before it', () => {
    const { start, upstreams } = bench()
    const { events, stop } = start()
    const upstream = upstreams[0]!.ready()
    upstream.interim('Run the')
    stop()
    expect(upstream.ended).toBe(true)
    vi.advanceTimersByTime(2_900)
    expect(events.at(-1)?.type).toBe('interim')
    upstream.final('Run the tests.')
    expect(events.slice(-2)).toEqual([{ type: 'final', text: 'Run the tests.' }, { type: 'end' }])
    expect(upstream.closed).toBe(true)
  })

  it('waits a second for a word said just before the stop, three once it shows', () => {
    const { start, upstreams } = bench()
    const quiet = start()
    upstreams[0]!.ready()
    quiet.stop()
    vi.advanceTimersByTime(1_000)
    expect(quiet.events).toEqual([{ type: 'end' }])
    const late = start()
    upstreams[1]!.ready()
    late.stop()
    vi.advanceTimersByTime(900)
    upstreams[1]!.interim('merge')
    vi.advanceTimersByTime(2_900)
    expect(late.events.at(-1)?.type).toBe('interim')
    vi.advanceTimersByTime(100)
    expect(late.events.at(-1)).toEqual({ type: 'end' })
  })

  it('a stop before the model is ready still sends the whole of what was said', () => {
    const { start, upstreams } = bench()
    const { say, stop, events } = start()
    say('short')
    stop()
    vi.advanceTimersByTime(2_000)
    expect(events).toEqual([])
    const upstream = upstreams[0]!.ready()
    expect(upstream.heard).toEqual(['short'])
    expect(upstream.ended).toBe(true)
  })

  describe('a refusal', () => {
    it('goes on with the second model, which hears the open phrase from its start and not the ready ones', () => {
      const { start, upstreams, lines } = bench()
      const { say, events } = start()
      upstreams[0]!.ready()
      say('old', 'old', 'old', 'old', 'old')
      upstreams[0]!.final('Old.')
      say('new', 'phrase')
      upstreams[0]!.interim('New')
      upstreams[0]!.on.close(1011, 'You exceeded your current quota')
      const second = upstreams[1]!.ready()
      expect(second.model).toBe(`models/${FALLBACK_LIVE_MODEL}`)
      expect(second.heard.filter((word) => word !== 'old')).toEqual(['new', 'phrase'])
      expect(second.heard.filter((word) => word === 'old').length).toBeLessThan(5)
      second.final('New phrase.')
      expect(events.at(-1)).toEqual({ type: 'final', text: 'New phrase.' })
      expect(lines.join('\n')).not.toMatch(/Old|New/)
    })

    it('what the refused model says later is nobody\'s', () => {
      const { start, upstreams } = bench()
      const { events } = start()
      upstreams[0]!.ready().on.close(1011, 'internal')
      upstreams[0]!.final('Ghost')
      expect(events).toEqual([])
    })

    it('a model that never gets ready counts as refused', () => {
      const { start, upstreams } = bench()
      start()
      vi.advanceTimersByTime(8_000)
      expect(upstreams[0]!.closed).toBe(true)
      expect(upstreams).toHaveLength(2)
    })

    it('leaves the refused model out of the next dictations for a while: a minute after the quota, longer after a failure', () => {
      const { start, upstreams } = bench()
      start()
      upstreams[0]!.on.close(1011, 'Resource has been exhausted (quota)')
      start()
      expect(upstreams[2]!.ready().model).toBe(`models/${FALLBACK_LIVE_MODEL}`)
      vi.advanceTimersByTime(61_000)
      start()
      expect(upstreams.at(-1)!.ready().model).toBe(`models/${LIVE_MODEL}`)
    })

    it('of both models ends with the reason when LiteLLM is not set', () => {
      const { start, upstreams } = bench()
      const { events } = start()
      upstreams[0]!.on.close(1011, 'internal')
      upstreams[1]!.on.close(1011, 'quota exceeded')
      expect(events).toMatchObject([{ type: 'end', notice: { code: 'dictation.liveQuota' } }])
      expect(start().events).toMatchObject([{ type: 'end', notice: { code: 'dictation.liveQuota' } }])
      expect(upstreams).toHaveLength(2)
    })

    it('of the key does not ask the second model, and a new key is tried at once', () => {
      const { start, upstreams, env } = bench()
      const { events } = start()
      upstreams[0]!.on.close(1007, 'API key not valid. Please pass a valid API key.')
      expect(events).toMatchObject([{ type: 'end', notice: { code: 'dictation.liveKey' } }])
      expect(upstreams).toHaveLength(1)
      env.EVEN_KEEL_DICTATION_KEY = 'other-key'
      start()
      expect(upstreams[1]!.key).toBe('other-key')
    })

    it('of both with LiteLLM set goes on as a recording: what was said is transcribed after the stop', async () => {
      const calls: [Buffer, string, RecordingDetails | undefined][] = []
      const { start, upstreams } = bench({ litellm: true, transcribe: async (audio, type, details) => (calls.push([Buffer.from(audio, 'base64'), type, details]), 'one two') })
      const { events, say, stop } = start()
      say('one')
      upstreams[0]!.on.close(1011, 'internal')
      upstreams[1]!.on.close(1011, 'internal')
      expect(events).toMatchObject([{ type: 'recorded', notice: { code: 'dictation.liveFailed' } }])
      say('two')
      stop()
      await vi.advanceTimersByTimeAsync(0)
      expect(events.slice(1)).toEqual([{ type: 'final', text: 'one two' }, { type: 'end' }])
      const [wav, type, details] = calls[0]!
      expect(type).toBe('audio/wav')
      expect(details).toEqual({ languages: ['ru'], ms: 200 })
      expect(wav.subarray(44).toString()).toBe(sound('one').toString() + sound('two').toString())
    })

    it('of the recording too ends with that reason', async () => {
      const { start, upstreams } = bench({ litellm: true, transcribe: async () => { throw fail('dictation.quota', {}) } })
      const { events, say, stop } = start()
      say('one')
      upstreams[0]!.on.close(1011, 'internal')
      upstreams[1]!.on.close(1011, 'internal')
      stop()
      await vi.advanceTimersByTimeAsync(0)
      expect(events.at(-1)).toMatchObject({ type: 'end', notice: { code: 'dictation.quota' } })
    })

    it('after the stop with nothing left to hear is the end', () => {
      const { start, upstreams } = bench()
      const { events, stop } = start()
      upstreams[0]!.ready()
      stop()
      upstreams[0]!.on.close(1000, '')
      expect(events).toEqual([{ type: 'end' }])
      expect(upstreams).toHaveLength(1)
    })
  })

  it('stops by itself before Google\'s ten minutes and when Google says it goes, the last words written', () => {
    const { start, upstreams, live } = bench()
    const { id, events } = start()
    upstreams[0]!.ready()
    for (let at = 0; at < LIVE_LIMIT_MS; at += 10_000) {
      live.feed(id, undefined, sound('talk'))
      vi.advanceTimersByTime(10_000)
    }
    upstreams[0]!.final('Talk.')
    expect(events).toMatchObject([{ type: 'stopped' }, { type: 'final' }, { type: 'end', notice: { code: 'dictation.limit' } }])
    const second = start()
    upstreams[1]!.ready().on.message({ goAway: { timeLeft: '10s' } })
    vi.advanceTimersByTime(1_000)
    expect(second.events).toMatchObject([{ type: 'stopped' }, { type: 'end', notice: { code: 'dictation.limit' } }])
  })

  it('ends when no sound comes any more', () => {
    const { start, upstreams } = bench()
    const { events } = start()
    upstreams[0]!.ready()
    vi.advanceTimersByTime(31_000 + 1_000)
    expect(events).toEqual([{ type: 'stopped' }, { type: 'end' }])
    expect(upstreams[0]!.closed).toBe(true)
  })

  it('takes the sound of its own device alone, and says when the dictation is gone', () => {
    const { live, upstreams } = bench()
    const id = live.open({ words: [], languages: [] }, 'd1', () => {})
    upstreams[0]!.ready()
    expect(live.feed(id, 'd2', sound('no'))).toBe(false)
    expect(live.feed(id, 'd1', sound('yes'))).toBe(true)
    expect(upstreams[0]!.heard).toEqual(['yes'])
    live.close(id)
    expect(upstreams[0]!.closed).toBe(true)
    expect(live.feed(id, 'd1', sound('late'))).toBe(false)
  })

  it('writes the tokens of every model it used for Tally, the parts of one added up', async () => {
    vi.useRealTimers()
    const db = await memoryDatabase()
    const { start, upstreams } = bench({ db: async () => db })
    const { stop } = start()
    upstreams[0]!.ready()
    upstreams[0]!.on.message({ usageMetadata: { promptTokenCount: 50, responseTokenCount: 4 } })
    upstreams[0]!.on.message({ usageMetadata: { promptTokenCount: 25, responseTokenCount: 2 } })
    upstreams[0]!.on.close(1011, 'internal')
    upstreams[1]!.ready().on.message({ usageMetadata: { promptTokenCount: 10, responseTokenCount: 1 } })
    stop()
    upstreams[1]!.final('Done.')
    await vi.waitFor(async () => {
      const rows = await readTranslationSpend(db)
      expect(rows.map(({ model, input, output, entrypoint, account }) => ({ model, input, output, entrypoint, account })).sort((a, b) => b.input - a.input)).toEqual([
        { model: `google-${LIVE_MODEL}`, input: 75, output: 6, entrypoint: 'chat-dictation', account: 'google' },
        { model: `google-${FALLBACK_LIVE_MODEL}`, input: 10, output: 1, entrypoint: 'chat-dictation', account: 'google' },
      ])
    })
  })

  it('logs one line a dictation with its length, model and wait, never the text', () => {
    const { start, upstreams, lines } = bench()
    const { say, stop } = start()
    upstreams[0]!.ready()
    say('one', 'two')
    upstreams[0]!.interim('Secret')
    stop()
    upstreams[0]!.final('Secret plan.')
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(new RegExp(`^dictation: live, 0\\.2 s, ${LIVE_MODEL}, .*12 chars`))
    expect(lines[0]).not.toContain('Secret')
  })
})

it('wavOf puts a header of 16 kHz mono before the sound', () => {
  const wav = wavOf([Buffer.from([1, 0]), Buffer.from([2, 0])])
  expect(wav.subarray(0, 4).toString()).toBe('RIFF')
  expect(wav.readUInt32LE(24)).toBe(16_000)
  expect(wav.readUInt16LE(22)).toBe(1)
  expect(wav.readUInt32LE(40)).toBe(4)
  expect([...wav.subarray(44)]).toEqual([1, 0, 2, 0])
})
