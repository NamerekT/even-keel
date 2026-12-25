import { describe, expect, it, vi } from 'vitest'
import { DICTATION, DICTATION_KEY } from '../secrets/catalog.js'
import type { LineCheck, OwnCheck } from './live-check.js'
import type { DictationForm } from './modes.js'
import type { LiveServer } from './own-line.js'
import { DictationSetup } from './setup.js'

const PHRASE = 'Hello world, this is a test.'
const OWN = { [DICTATION.recordingMode]: 'own', [DICTATION.url]: 'https://speech.example.com/v1', [DICTATION.key]: 'saved-key', [DICTATION.model]: 'whisper-1', [DICTATION.way]: 'transcriptions' }
const CLASSIFIER = { TALLY_LLM_URL: 'https://llm.example.com/v1', TALLY_LLM_KEY: 'llm-key' }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

type Answers = (url: string, init: RequestInit) => Response | Promise<Response>
const hears: Answers = (url) => (url.endsWith('/audio/transcriptions') ? json({ text: PHRASE }) : json({}, 404))

function bench(saved: Record<string, string> = {}, { answers = hears, live = { ok: true, ms: 600 } as LineCheck, own = { ok: false, why: 'model' } as OwnCheck } = {}) {
  const env: NodeJS.ProcessEnv = { ...saved }
  const request = vi.fn(async (url: string, init: RequestInit) => answers(url, init))
  const checkLive = vi.fn(async (_key: string, _sound: Buffer) => live)
  const checkOwn = vi.fn(async (_server: LiveServer, _sound: Buffer) => own)
  const update = vi.fn((values: Record<string, string | null>) => {
    for (const [name, value] of Object.entries(values)) {
      if (value === null) delete env[name]
      else env[name] = value
    }
  })
  const setup = new DictationSetup({ update, env: () => env, request: request as unknown as typeof fetch, live: checkLive, own: checkOwn })
  const keys = () => request.mock.calls.map(([url, init]) => [new URL(url).host, (init.headers as Record<string, string>).authorization])
  return { setup, env, request, update, checkLive, checkOwn, keys }
}
const recording = (form: Partial<Extract<DictationForm, { card: 'recording' }>>): DictationForm => ({ card: 'recording', mode: 'own', url: OWN[DICTATION.url]!, key: '', model: 'whisper-1', force: false, ...form })
const live = (form: Partial<Extract<DictationForm, { card: 'live' }>>): DictationForm => ({ card: 'live', mode: 'google', url: '', key: '', model: '', force: false, ...form })
const LIVE = { [DICTATION.liveMode]: 'own', [DICTATION.liveUrl]: 'https://live.example.com/v1', [DICTATION.liveKey]: 'live-key', [DICTATION.liveModel]: 'voxtral', [DICTATION.liveWay]: 'vllm' }
const liveOwn = (form: Partial<Extract<DictationForm, { card: 'live' }>>): DictationForm => live({ mode: 'own', url: LIVE[DICTATION.liveUrl]!, model: 'voxtral', ...form })

describe('Settings → Dictation: recordings', () => {
  it('checks an own server with a real phrase and saves it whole, with the way it takes sound', async () => {
    const { setup, update, request } = bench()
    expect(await setup.apply(recording({ url: ' https://speech.example.com/v1/ ', key: 'new-key' }))).toMatchObject({ ok: true, ms: expect.any(Number) })
    expect(update).toHaveBeenCalledExactlyOnceWith({ ...OWN, [DICTATION.key]: 'new-key' })
    const sound = (request.mock.calls[0]![1].body as FormData).get('file') as File
    expect(sound.size).toBeGreaterThan(1_000)
  })

  it('finds out by itself that the model is a chat that hears', async () => {
    const { setup, env } = bench({}, { answers: (url, init) => (url.endsWith('/chat/completions') && String(init.body).includes('input_audio') ? json({ choices: [{ message: { content: PHRASE } }] }) : json({}, 404)) })
    expect(await setup.apply(recording({ model: 'chat-audio' }))).toMatchObject({ ok: true })
    expect(env[DICTATION.way]).toBe('audio')
  })

  it('changes nothing while the check fails', async () => {
    for (const status of [401, 429, 500, 404]) {
      const { setup, env, update } = bench(OWN, { answers: () => json({}, status) })
      expect((await setup.apply(recording({ url: 'https://other.example.com/v1', key: 'other', model: 'other' }))).ok).toBe(false)
      expect(update).not.toHaveBeenCalled()
      expect(env).toEqual(OWN)
    }
  })

  it('never sends the saved key to a new address, and forgets it once that one is saved', async () => {
    const { setup, env, keys } = bench(OWN)
    await setup.models({ card: 'recording', mode: 'own', url: 'https://other.example.com/v1', key: '' })
    expect(await setup.apply(recording({ url: 'https://other.example.com/v1' }))).toMatchObject({ ok: true })
    expect(keys()).toEqual([['other.example.com', undefined], ['other.example.com', undefined]])
    expect(env[DICTATION.key]).toBeUndefined()
  })

  it('keeps the saved key for the same address, however it is written', async () => {
    const { setup, update, keys } = bench(OWN)
    expect(await setup.apply(recording({ url: 'https://speech.example.com/v1/' }))).toMatchObject({ ok: true })
    expect(keys()).toEqual([['speech.example.com', 'Bearer saved-key']])
    expect(update).not.toHaveBeenCalled()
  })

  it('writes the key it checked even if another page changed the server meanwhile', async () => {
    const { setup, env } = bench(OWN, { answers: (url) => (Object.assign(env, { [DICTATION.url]: 'https://third.example.com/v1', [DICTATION.key]: 'third-key' }), hears(url, {})) })
    await setup.apply(recording({}))
    expect(env).toEqual(OWN)
  })

  it('says why a check failed', async () => {
    const why = async (answers: Answers) => {
      const answer = await bench(OWN, { answers }).setup.apply(recording({}))
      return answer.ok ? 'ok' : answer.why
    }
    const listing = (rest: Answers): Answers => (url, init) => (url.endsWith('/models') ? json({ data: [{ id: 'gpt' }] }) : rest(url, init))
    expect(await why(async () => Promise.reject(new TypeError('fetch failed')))).toBe('silent')
    expect(await why(() => json({}, 403))).toBe('key')
    expect(await why(() => json({}, 429))).toBe('quota')
    expect(await why(listing(() => json({}, 404)))).toBe('model')
    expect(await why(listing(() => json({ choices: [{ message: { content: 'Hello! How can I help you?' } }] })))).toBe('model')
    expect(await why(() => json({}, 404))).toBe('address')
    expect(await why(() => new Response('<!doctype html>'))).toBe('address')
    expect(await why(() => json({}, 502))).toBe('failed')
  })

  it('refuses what is no address without asking anybody', async () => {
    for (const url of ['speech.example.com', 'ftp://speech.example.com', 'https://user:word@speech.example.com']) {
      const { setup, request, update } = bench()
      expect(await setup.apply(recording({ url, force: true }))).toEqual({ ok: false, why: 'address' })
      expect(await setup.models({ card: 'recording', mode: 'own', url, key: '' })).toEqual([])
      expect(request).not.toHaveBeenCalled()
      expect(update).not.toHaveBeenCalled()
    }
  })

  it('saves unchecked when told to, and then forgets the way of the server before', async () => {
    const { setup, env, request } = bench(OWN)
    expect(await setup.apply(recording({ url: 'https://off.example.com/v1', force: true }))).toEqual({ ok: true })
    expect(request).not.toHaveBeenCalled()
    expect(env).toEqual({ [DICTATION.recordingMode]: 'own', [DICTATION.url]: 'https://off.example.com/v1', [DICTATION.model]: 'whisper-1' })
  })

  it('turns off without a check and keeps the server and its key', async () => {
    const { setup, env, request } = bench(OWN)
    expect(await setup.apply(recording({ mode: 'off' }))).toEqual({ ok: true })
    expect(request).not.toHaveBeenCalled()
    expect(env).toEqual({ ...OWN, [DICTATION.recordingMode]: 'off' })
  })

  it('checks the classifier through its own connection and saves only the model', async () => {
    const { setup, update, keys } = bench(CLASSIFIER, { answers: () => json({ choices: [{ message: { content: PHRASE } }] }) })
    expect(await setup.apply(recording({ mode: 'classifier', model: 'gemini-test' }))).toMatchObject({ ok: true })
    expect(keys()).toEqual([['llm.example.com', 'Bearer llm-key']])
    expect(update).toHaveBeenCalledExactlyOnceWith({ TALLY_LLM_DICTATION_MODEL: 'gemini-test' })
    expect(await setup.apply(recording({ mode: 'classifier', model: '' }))).toMatchObject({ ok: true })
    expect(update).toHaveBeenLastCalledWith({ TALLY_LLM_DICTATION_MODEL: null })
  })
})

describe('Settings → Dictation: the models of a server', () => {
  it('are its list, once each; none where it gives no list', async () => {
    const list = (answers: Answers) => bench(OWN, { answers }).setup.models({ card: 'recording', mode: 'own', url: OWN[DICTATION.url]!, key: '' })
    expect(await list(() => json({ data: [{ id: 'b' }, { id: 'a' }, { id: 'b' }, {}, null] }))).toEqual(['b', 'a'])
    expect(await list(() => json({}, 404))).toEqual([])
    expect(await list(() => new Response('<html>'))).toEqual([])
    expect(await list(async () => Promise.reject(new Error('down')))).toEqual([])
  })

  it('of the classifier are asked with its own key', async () => {
    const { setup, keys } = bench(CLASSIFIER, { answers: () => json({ data: [{ id: 'a' }] }) })
    expect(await setup.models({ card: 'recording', mode: 'classifier', url: 'https://other.example.com', key: 'typed' })).toEqual(['a'])
    expect(keys()).toEqual([['llm.example.com', 'Bearer llm-key']])
  })
})

describe('Settings → Dictation: live', () => {
  it('checks a new key with the phrase and turns live dictation on', async () => {
    const { setup, update, checkLive } = bench()
    expect(await setup.apply(live({ key: ' new ' }))).toEqual({ ok: true, ms: 600 })
    expect(checkLive).toHaveBeenCalledExactlyOnceWith('new', expect.any(Buffer))
    expect(update).toHaveBeenCalledExactlyOnceWith({ [DICTATION.liveMode]: 'google', [DICTATION_KEY]: 'new' })
  })

  it('checks a key saved before the section and writes nothing', async () => {
    const { setup, update, checkLive } = bench({ [DICTATION_KEY]: 'old' })
    expect(await setup.apply(live({}))).toEqual({ ok: true, ms: 600 })
    expect(checkLive.mock.calls[0]![0]).toBe('old')
    expect(update).not.toHaveBeenCalled()
  })

  it('keeps the saved key when the new one is refused, and asks for one where none is', async () => {
    const { setup, env } = bench({ [DICTATION_KEY]: 'old' }, { live: { ok: false, why: 'key' } })
    expect(await setup.apply(live({ key: 'bad' }))).toEqual({ ok: false, why: 'key' })
    expect(env).toEqual({ [DICTATION_KEY]: 'old' })
    expect(await bench().setup.apply(live({ force: true }))).toEqual({ ok: false, why: 'key' })
  })

  it('turned off keeps the key, and back on needs none typed', async () => {
    const { setup, env } = bench({ [DICTATION_KEY]: 'old' })
    await setup.apply(live({ mode: 'off' }))
    expect(env).toEqual({ [DICTATION_KEY]: 'old', [DICTATION.liveMode]: 'off' })
    await setup.apply(live({}))
    expect(env).toEqual({ [DICTATION_KEY]: 'old', [DICTATION.liveMode]: 'google' })
  })
})

describe('Settings → Dictation: live through an own server (BTN-2380)', () => {
  it('checks it with the phrase and saves it whole, with the dialect found', async () => {
    const { setup, update, checkOwn, request } = bench({}, { own: { ok: true, ms: 700, way: 'vllm' } })
    expect(await setup.apply(liveOwn({ url: ' https://live.example.com/v1/ ', key: ' live-key ' }))).toEqual({ ok: true, ms: 700 })
    expect(checkOwn).toHaveBeenCalledExactlyOnceWith({ url: 'https://live.example.com/v1', key: 'live-key', model: 'voxtral' }, expect.any(Buffer))
    expect(update).toHaveBeenCalledExactlyOnceWith(LIVE)
    expect(request).not.toHaveBeenCalled()
  })

  it('looks for the dialect anew though one is saved: the server may have changed', async () => {
    const { setup, env, checkOwn } = bench(LIVE, { own: { ok: true, ms: 700, way: 'openai' } })
    await setup.apply(liveOwn({}))
    expect(checkOwn.mock.calls[0]![0]).toEqual({ url: 'https://live.example.com/v1', key: 'live-key', model: 'voxtral' })
    expect(env).toEqual({ ...LIVE, [DICTATION.liveWay]: 'openai' })
  })

  it('saved unchecked at another address, forgets the dialect and the key of the one before', async () => {
    const { setup, env, checkOwn } = bench(LIVE)
    expect(await setup.apply(liveOwn({ url: 'https://off.example.com/v1', force: true }))).toEqual({ ok: true })
    expect(checkOwn).not.toHaveBeenCalled()
    expect(env).toEqual({ [DICTATION.liveMode]: 'own', [DICTATION.liveUrl]: 'https://off.example.com/v1', [DICTATION.liveModel]: 'voxtral' })
  })

  it('turned off or switched to Google keeps the server', async () => {
    const { setup, env } = bench(LIVE)
    await setup.apply(live({ mode: 'off' }))
    expect(env).toEqual({ ...LIVE, [DICTATION.liveMode]: 'off' })
    await setup.apply(live({ key: 'google-key' }))
    expect(env).toEqual({ ...LIVE, [DICTATION.liveMode]: 'google', [DICTATION_KEY]: 'google-key' })
  })

  it('says of a model that hears only recordings that it belongs to the other card, and changes nothing', async () => {
    for (const why of ['model', 'failed', 'address'] as const) {
      const { setup, update } = bench({}, { own: { ok: false, why } })
      expect(await setup.apply(liveOwn({ model: 'whisper-1' }))).toEqual({ ok: false, why: 'kind' })
      expect(update).not.toHaveBeenCalled()
    }
  })

  it('says the live trouble when the model hears nothing at all, and asks no more after a refused key', async () => {
    expect(await bench({}, { own: { ok: false, why: 'address' }, answers: () => json({}, 404) }).setup.apply(liveOwn({}))).toEqual({ ok: false, why: 'address' })
    const { setup, request } = bench({}, { own: { ok: false, why: 'key' } })
    expect(await setup.apply(liveOwn({}))).toEqual({ ok: false, why: 'key' })
    expect(request).not.toHaveBeenCalled()
  })

  it('says of a live model among the recordings that it belongs to the other card, the classifier\'s too', async () => {
    const answers: Answers = (url) => (url.endsWith('/models') ? json({ data: [] }) : json({}, 400))
    const own: OwnCheck = { ok: true, ms: 700, way: 'openai' }
    const { setup, checkOwn, update } = bench(CLASSIFIER, { answers, own })
    expect(await setup.apply(recording({ key: 'typed', model: 'live-model' }))).toEqual({ ok: false, why: 'kind' })
    expect(checkOwn).toHaveBeenLastCalledWith({ url: 'https://speech.example.com/v1', key: 'typed', model: 'live-model' }, expect.any(Buffer))
    expect(await setup.apply(recording({ mode: 'classifier', model: 'live-model' }))).toEqual({ ok: false, why: 'kind' })
    expect(checkOwn).toHaveBeenLastCalledWith({ url: 'https://llm.example.com/v1', key: 'llm-key', model: 'live-model' }, expect.any(Buffer))
    expect(update).not.toHaveBeenCalled()
  })

  it('finds the key of a model moved from the other card by its address, and gives it to no other', async () => {
    const { setup, env, checkOwn } = bench({ ...OWN, ...CLASSIFIER }, { own: { ok: true, ms: 700, way: 'openai' } })
    const asked = async (url: string) => {
      await setup.apply(liveOwn({ url }))
      return checkOwn.mock.lastCall![0].key
    }
    expect(await asked('https://speech.example.com/v1')).toBe('saved-key')
    expect(env[DICTATION.liveKey]).toBe('saved-key')
    expect(await asked('https://llm.example.com/v1/')).toBe('llm-key')
    expect(await asked('https://third.example.com/v1')).toBeUndefined()
    expect(env[DICTATION.liveKey]).toBeUndefined()
  })
})
