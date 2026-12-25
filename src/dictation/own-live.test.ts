import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DICTATION } from '../secrets/catalog.js'
import type { LiveEvent } from './live-model.js'
import { LiveDictations } from './live.js'
import type { LiveWay } from './own-line.js'
import { fakeServer, levelsOf, sound, type FakeRealtime, type FakeVllm } from './own-server.fixture.js'
import type { RecordingDetails } from './transcribe.js'

const WAV_HEAD_BYTES = 44
const PAUSE = Array<number>(7).fill(0)

/** A dictation through a fake server of the user; `status` is what its `/models` answers with. */
function bench(serves: LiveWay, { checked = true, status = 200, recorder = true } = {}) {
  const { lines, connect } = fakeServer(serves)
  const log: string[] = []
  const recorded: number[][] = []
  const env: NodeJS.ProcessEnv = {
    [DICTATION.liveMode]: 'own', [DICTATION.liveUrl]: 'https://own.example.com/v1', [DICTATION.liveKey]: 'fake-key', [DICTATION.liveModel]: 'live-model', ...(checked && { [DICTATION.liveWay]: serves }),
  }
  const request = vi.fn(async (_url: string) => new Response(JSON.stringify({ data: [{ id: 'live-model' }] }), { status }))
  const transcribe = async (audio: string, _type: string, _details?: RecordingDetails) => {
    recorded.push(levelsOf(Buffer.from(audio, 'base64').subarray(WAV_HEAD_BYTES)))
    return 'from the recording'
  }
  const live = new LiveDictations(() => Promise.reject(new Error('no database here')), { available: () => recorder, transcribe }, {
    env: () => env, log: (line) => log.push(line), own: { connect, request: request as unknown as typeof fetch },
  })
  const start = () => {
    const events: LiveEvent[] = []
    const id = live.open({ words: ['Demo Shop', 'a <tag>'], languages: ['uk-UA', 'de'] }, undefined, (event) => events.push(event))
    return { events, say: (...levels: number[]) => levels.forEach((level) => live.feed(id, undefined, sound(level))), stop: () => live.feed(id, undefined, undefined, true) }
  }
  return { live, lines, log, env, request, recorded, start }
}
const texts = (events: LiveEvent[]) => events.map((event) => ('text' in event ? `${event.type}: ${event.text}` : 'notice' in event && event.notice ? `${event.type}: ${event.notice.code}` : event.type))

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

describe.each(['openai', 'litellm'] as const)('live dictation through an own server that speaks %s (BTN-2380)', (way) => {
  const open = (options: Parameters<typeof bench>[1] = {}) => {
    const all = bench(way, options)
    const dictation = all.start()
    return { ...all, ...dictation, line: all.lines[0]! as FakeRealtime }
  }

  it('asks at its address with the key in a header, and names the model its way', () => {
    const { line } = open()
    line.open()
    expect(`${line.address.origin}${line.address.pathname}`).toBe('wss://own.example.com/v1/realtime')
    expect(line.address.searchParams.get('model')).toBe(way === 'litellm' ? 'live-model' : null)
    expect(line.address.searchParams.get('intent')).toBe('transcription')
    expect(line.address.href).not.toContain('fake-key')
    expect(line.headers).toEqual({ authorization: 'Bearer fake-key' })
    expect(line.sent[0]).toMatchObject({ type: 'session.update', session: { type: 'transcription', audio: { input: { format: { type: 'audio/pcm', rate: 24_000 }, transcription: { model: 'live-model' }, turn_detection: null } } } })
  })

  it('sends what was said before it was ready, and shows the words as they come and each phrase once', () => {
    const { line, say, events } = open()
    say(1000)
    expect(line.sent).toEqual([])
    line.open()
    say(1100, ...PAUSE)
    expect(line.phrases).toEqual([[1000, 1100, ...PAUSE]])
    line.words('Run')
    line.words(' the tests')
    line.written('Run the tests.')
    expect(texts(events)).toEqual(['interim: Run', 'interim: Run the tests', 'final: Run the tests.'])
  })

  it('a stop sends the phrase begun, and the dictation ends with its text', () => {
    const { line, say, stop, events } = open()
    line.open()
    say(1000, 1100)
    stop()
    expect(line.phrases).toEqual([[1000, 1100]])
    vi.advanceTimersByTime(5_000)
    expect(events).toEqual([])
    line.written('Merge it.')
    expect(texts(events)).toEqual(['final: Merge it.', 'end'])
    expect(line.closed).toBe(true)
  })

  it('a stop after a pause sends no phrase of silence and ends at once', () => {
    const { line, say, stop, events } = open()
    line.open()
    say(1000, ...PAUSE)
    line.written('Merge it.')
    say(0, 0)
    stop()
    vi.advanceTimersByTime(1)
    expect(line.phrases).toHaveLength(1)
    expect(texts(events)).toEqual(['final: Merge it.', 'end'])
  })

  it('writes phrases in the order they were said though the later one is ready first', () => {
    const { line, say, stop, events } = open()
    line.open()
    say(1000, ...PAUSE, 2000, ...PAUSE)
    line.words('One', 1)
    line.written('Two.', 2)
    expect(texts(events)).toEqual(['interim: One', 'interim: One Two.'])
    stop()
    line.written('One.', 1)
    expect(texts(events).slice(2)).toEqual(['final: One.', 'final: Two.', 'end'])
  })

  it('gives the words and the languages as hints, and goes on where they are refused', () => {
    const { line, say, events } = open()
    line.knowsHints = false
    line.open()
    const { keywords, languages } = line.sent[1].session.audio.input.transcription
    expect(keywords).toEqual(expect.arrayContaining(['worktree', 'Demo Shop']))
    expect(keywords).not.toContain('a <tag>')
    expect(languages).toEqual(['uk', 'de', 'en'])
    say(1000, ...PAUSE)
    line.written('Run.')
    expect(texts(events)).toEqual(['final: Run.'])
  })

  it('a break in mid-speech goes on as a recording that has everything not written yet, and nothing twice', async () => {
    const { line, say, stop, events, recorded } = open()
    line.open()
    say(1000, ...PAUSE, 2000, 2100)
    line.written('One.')
    say(2200)
    line.breakOff()
    say(2300)
    expect(texts(events)).toEqual(['final: One.', 'recorded: dictation.ownFailed'])
    stop()
    await vi.advanceTimersByTimeAsync(0)
    expect(recorded).toEqual([[2000, 2100, 2200, 2300]])
    expect(texts(events).slice(2)).toEqual(['final: from the recording', 'end'])
  })

  it('last words that never come are heard from the recording', async () => {
    const { line, say, stop, events, recorded } = open()
    line.open()
    say(1000)
    stop()
    await vi.advanceTimersByTimeAsync(8_000)
    expect(recorded).toEqual([[1000]])
    expect(texts(events)).toEqual(['recorded: dictation.ownFailed', 'final: from the recording', 'end'])
  })

  it.each([
    [{ code: 'insufficient_quota', message: 'You exceeded your current quota' }, 'dictation.ownQuota'],
    [{ code: 'invalid_api_key', message: 'Incorrect API key provided' }, 'dictation.ownKey'],
    [{ type: 'server_error', message: 'The server had an error' }, 'dictation.ownFailed'],
  ])('a refusal in mid-speech is said by its reason: %o', (error, code) => {
    const { line, say, events, lines } = open({ recorder: false })
    line.open()
    say(1000)
    line.say({ type: 'error', error })
    expect(texts(events)).toEqual([`end: ${code}`])
    expect(lines).toHaveLength(1)
  })

  it('counts the tokens the server names', () => {
    const { line, say, stop, log } = open()
    line.open()
    say(1000, ...PAUSE, 2000)
    line.written('One.')
    stop()
    line.written('Two.')
    expect(log.at(-1)).toContain(`live-model (${way}) 20+4 tokens in 2 messages`)
    expect(log.join()).not.toContain('One.')
  })
})

describe('live dictation through an own vLLM (BTN-2380)', () => {
  const open = (options: Parameters<typeof bench>[1] = {}) => {
    const all = bench('vllm', options)
    const dictation = all.start()
    return { ...all, ...dictation, line: all.lines[0]! as FakeVllm }
  }

  it('names the model in the session and takes the page\'s sound as it is', () => {
    const { line, say, events } = open()
    say(1000)
    line.open()
    expect(line.address.href).toBe('wss://own.example.com/v1/realtime')
    expect(line.model).toBe('live-model')
    line.words('Run')
    say(1100, ...PAUSE)
    line.words(' it')
    line.written('Run it.')
    expect(line.phrases).toEqual([[1000, 1100, ...PAUSE]])
    expect(texts(events)).toEqual(['interim: Run', 'interim: Run it', 'final: Run it.'])
  })

  it('keeps the sound said while a phrase is being written, and gives it in the next one', () => {
    const { line, say, stop, events } = open()
    line.open()
    say(1000, ...PAUSE, 2000, 2100)
    line.written('One.')
    say(2200)
    expect(line.lost).toEqual([])
    vi.advanceTimersByTime(50)
    stop()
    expect(line.phrases).toEqual([[1000, ...PAUSE], [2000, 2100, 2200]])
    line.written('Two.')
    expect(line.lost).toEqual([])
    expect(texts(events)).toEqual(['final: One.', 'final: Two.', 'end'])
  })

  it('a stop while a phrase is being written still waits for what was said after it', () => {
    const { line, say, stop, events } = open()
    line.open()
    say(1000, ...PAUSE, 2000)
    stop()
    line.written('One.')
    expect(texts(events)).toEqual(['final: One.'])
    vi.advanceTimersByTime(50)
    line.written('Two.')
    expect(texts(events)).toEqual(['final: One.', 'final: Two.', 'end'])
  })

  it('a break in mid-speech goes on as a recording, the sound that waited here included', async () => {
    const { line, say, stop, recorded } = open()
    line.open()
    say(1000, ...PAUSE)
    line.written('One.')
    say(2000)
    vi.advanceTimersByTime(50)
    say(2100, ...PAUSE, 3000)
    line.say({ type: 'error', error: 'CUDA out of memory', code: 'processing_error' })
    stop()
    await vi.advanceTimersByTimeAsync(0)
    expect(recorded).toEqual([[2000, 2100, ...PAUSE, 3000]])
  })
})

describe('an own server saved without a check (BTN-2380)', () => {
  it('is tried in every dialect, hears the whole of what was said, and is known the next time', async () => {
    const { lines, start } = bench('vllm', { checked: false })
    const { say, events } = start()
    say(1000)
    // LiteLLM's address, OpenAI's, then its own.
    for (const at of [0, 1, 2]) {
      await vi.waitFor(() => expect(lines).toHaveLength(at + 1))
      lines[at]!.open()
    }
    say(...PAUSE)
    ;(lines[2] as FakeVllm).written('One.')
    expect(lines[2]!.phrases).toEqual([[1000, ...PAUSE]])
    expect(texts(events)).toEqual(['final: One.'])
    start()
    expect(lines).toHaveLength(4)
    expect(lines[3]!.address.href).toBe('wss://own.example.com/v1/realtime')
  })

  it('a dialect the server does not route is a refused handshake: the next one is asked', async () => {
    const { lines, start } = bench('openai', { checked: false })
    start()
    lines[0]!.breakOff()
    await vi.waitFor(() => expect(lines).toHaveLength(2))
    expect(lines[1]!.address.searchParams.has('model')).toBe(false)
  })

  it('that speaks none is left out for five minutes, and a new model is tried at once', async () => {
    const { lines, start, env } = bench('openai', { checked: false, status: 404 })
    const { events } = start()
    for (const at of [0, 1, 2]) {
      await vi.waitFor(() => expect(lines).toHaveLength(at + 1))
      lines[at]!.breakOff()
    }
    await vi.waitFor(() => expect(texts(events)).toEqual(['recorded: dictation.ownFailed']))
    expect(texts(start().events)).toEqual(['recorded: dictation.ownFailed'])
    expect(lines).toHaveLength(3)
    env[DICTATION.liveModel] = 'another'
    start()
    expect(lines).toHaveLength(4)
  })

  it.each([[401, 'dictation.ownKey'], [429, 'dictation.ownQuota']])('that answers %i asks no more dialects', async (status, code) => {
    const { lines, start, request } = bench('openai', { checked: false, status })
    const { events } = start()
    lines[0]!.breakOff()
    await vi.waitFor(() => expect(texts(events)).toEqual([`recorded: ${code}`]))
    expect(lines).toHaveLength(1)
    expect(request.mock.calls[0]![0]).toBe('https://own.example.com/v1/models')
  })
})
