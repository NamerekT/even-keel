import { describe, expect, it, vi } from 'vitest'
import { readTranslationSpend } from '../badge/translate.js'
import { NoticeError } from '../notice/notice.js'
import { memoryDatabase } from '../storage/memory.js'
import { DICTATION_MODEL, Dictation, MAX_AUDIO_BYTES, speakerLanguages } from './transcribe.js'

const env = { TALLY_LLM_URL: 'https://llm.example.com/', TALLY_LLM_KEY: 'fake-key' }
const audio = Buffer.from('fake opus bytes').toString('base64')
const answer = (content: unknown = 'Нужно поправить pull request.') => new Response(JSON.stringify({
  id: 'chat-1', model: 'google-gemini-test', choices: [{ message: { content } }],
  usage: { prompt_tokens: 172, completion_tokens: 16 },
}))

async function failureOf(work: Promise<unknown>): Promise<string> {
  const error = await work.then(() => undefined, (caught: unknown) => caught)
  expect(error).toBeInstanceOf(NoticeError)
  return (error as NoticeError).notice.code
}

describe('dictation through LiteLLM', () => {
  it('is available only with an address and a key, read live', () => {
    let current: NodeJS.ProcessEnv = {}
    const dictation = new Dictation(async () => memoryDatabase(), { env: () => current })
    expect(dictation.available()).toBe(false)
    current = env
    expect(dictation.available()).toBe(true)
  })

  it('sends the recording as a file of its type to its own model and keeps the key on the service', async () => {
    const db = await memoryDatabase()
    const request = vi.fn(async () => answer())
    const dictation = new Dictation(async () => db, { env: () => env, request })
    expect(await dictation.transcribe(audio, 'audio/webm;codecs=opus')).toBe('Нужно поправить pull request.')
    const [url, init] = request.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://llm.example.com/chat/completions')
    expect(init.headers).toMatchObject({ authorization: 'Bearer fake-key' })
    const body = JSON.parse(init.body as string)
    expect(body.model).toBe(DICTATION_MODEL)
    expect(body.model).not.toBe('google-gemini-3.1-flash-lite')
    expect(body.messages[0].role).toBe('system')
    expect(body.messages[1].content).toEqual([{ type: 'file', file: { file_data: `data:audio/webm;base64,${audio}` } }])
  })

  it('names the speaker\'s languages in the prompt and forbids a close language or a dropped part (BTN-1905)', async () => {
    const request = vi.fn(async () => answer())
    const dictation = new Dictation(async () => memoryDatabase(), { env: () => env, request, log: () => {} })
    await dictation.transcribe(audio, 'audio/mp4', { languages: ['ru', 'de-DE', 'en'] })
    const [, init] = request.mock.calls[0] as unknown as [string, RequestInit]
    const prompt = JSON.parse(init.body as string).messages[0].content as string
    expect(prompt).toContain('Russian, German, English')
    expect(prompt).toMatch(/never .*close language/i)
    expect(prompt).toMatch(/do not drop/i)
  })

  it('names the built-in and the person\'s words in the prompt and cleans what comes back (BTN-2565)', async () => {
    const request = vi.fn(async () => answer('Э-э, запусти OpenCart.'))
    const dictation = new Dictation(async () => memoryDatabase(), { env: () => env, request, log: () => {}, text: () => ({ words: ['Acme'], fixes: [['opencart', 'OpenCode']], fillers: true }) })
    expect(await dictation.transcribe(audio, 'audio/mp4')).toBe('Запусти OpenCode.')
    const [, init] = request.mock.calls[0] as unknown as [string, RequestInit]
    expect(JSON.parse(init.body as string).messages[0].content).toMatch(/worktree, .*, Acme\./)
  })

  it('keeps known language codes only, once each, English always among them', () => {
    expect(speakerLanguages(['ru-RU', 'ru', 'RU-ua', '<b>', 'qq', 'de'])).toEqual(['Russian', 'German', 'English'])
    expect(speakerLanguages(['en-US'])).toEqual(['English'])
    expect(speakerLanguages([])).toEqual(['English'])
    expect(speakerLanguages(['fr', 'it', 'es', 'pt', 'pl', 'cs'])).toEqual(['French', 'Italian', 'Spanish', 'Portuguese', 'English'])
  })

  it('logs one line a recording with its format, size, length, model, wait and text length, never the text', async () => {
    const log = vi.fn()
    let clock = 1_000
    const dictation = new Dictation(async () => memoryDatabase(), {
      env: () => env, log, now: () => clock,
      request: async () => ((clock += 2_400), answer('Секретная фраза')),
    })
    await dictation.transcribe(audio, 'audio/mp4', { ms: 12_340 })
    expect(log).toHaveBeenCalledTimes(1)
    const line = log.mock.calls[0]![0] as string
    expect(line).toBe(`dictation: audio/mp4, ${Buffer.byteLength(audio, 'base64')} bytes, 12.3 s, ${DICTATION_MODEL}, answered in 2.4 s, 15 chars`)
    expect(line).not.toContain('Секрет')
  })

  it('names the recording in the line of a failure too', async () => {
    const log = vi.fn()
    const dictation = new Dictation(async () => memoryDatabase(), { env: () => env, log, request: async () => new Response('boom', { status: 500 }) })
    await dictation.transcribe(audio, 'audio/webm', {}).catch(() => undefined)
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/^dictation: audio\/webm, \d+ bytes, google-gemini-3\.5-flash-lite, HTTP 500 after \d+(\.\d)? s$/))
  })

  it('takes the model of its own variable', async () => {
    const request = vi.fn(async () => answer())
    const dictation = new Dictation(async () => memoryDatabase(), { env: () => ({ ...env, TALLY_LLM_MODEL: 'classifier-model', TALLY_LLM_DICTATION_MODEL: 'dictation-model' }), request })
    await dictation.transcribe(audio, 'audio/mp4')
    const [, init] = request.mock.calls[0] as unknown as [string, RequestInit]
    expect(JSON.parse(init.body as string).model).toBe('dictation-model')
  })

  it('writes the spend of each recording, an empty one too, for Tally', async () => {
    const db = await memoryDatabase()
    const dictation = new Dictation(async () => db, { env: () => env, request: async () => answer(''), now: () => Date.parse('2026-11-21T10:00:00Z') })
    expect(await dictation.transcribe(audio, 'audio/mp4')).toBe('')
    const rows = await readTranslationSpend(db)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ account: 'litellm', entrypoint: 'chat-dictation', model: 'google-gemini-test', input: 172, output: 16, at: '2026-11-21T10:00:00.000Z' })
    expect(rows[0]!.messageId).toMatch(/^chat-dictation:.+:google-gemini-test$/)
  })

  it('gives the text even when its spend cannot be written', async () => {
    const log = vi.fn()
    const dictation = new Dictation(async () => { throw new Error('storage gone') }, { env: () => env, request: async () => answer('Hallo'), log })
    expect(await dictation.transcribe(audio, 'audio/webm')).toBe('Hallo')
    expect(log).toHaveBeenCalledWith(expect.stringContaining('spend'))
  })

  it('tells the page why a recording was not transcribed', async () => {
    const dictation = (request: () => Promise<Response>, current: NodeJS.ProcessEnv = env) => new Dictation(async () => memoryDatabase(), { env: () => current, request, log: () => {} })
    expect(await failureOf(dictation(async () => answer(), {}).transcribe(audio, 'audio/webm'))).toBe('dictation.off')
    expect(await failureOf(dictation(async () => new Response('{"error":{"message":"quota"}}', { status: 429 })).transcribe(audio, 'audio/webm'))).toBe('dictation.quota')
    expect(await failureOf(dictation(async () => new Response('boom', { status: 500 })).transcribe(audio, 'audio/webm'))).toBe('dictation.failed')
    expect(await failureOf(dictation(async () => { throw new TypeError('fetch failed') }).transcribe(audio, 'audio/webm'))).toBe('dictation.failed')
    expect(await failureOf(dictation(async () => new Response('not json')).transcribe(audio, 'audio/webm'))).toBe('dictation.failed')
    expect(await failureOf(dictation(async () => answer({ parts: [] })).transcribe(audio, 'audio/webm'))).toBe('dictation.failed')
  })

  it('names a refused key, and finds the way of a server saved unchecked only once', async () => {
    const own = { EVEN_KEEL_DICTATION_RECORDING_MODE: 'own', EVEN_KEEL_DICTATION_RECORDING_URL: 'https://speech.example.com/v1', EVEN_KEEL_DICTATION_RECORDING_MODEL: 'chat-audio' }
    const log = vi.fn()
    let status = 200
    const request = vi.fn(async (url: string | URL | Request) => (String(url).endsWith('/chat/completions') && status === 200 ? answer('Hallo') : new Response('{}', { status: status === 200 ? 404 : status })))
    const db = await memoryDatabase()
    const dictation = new Dictation(async () => db, { env: () => own, request, log })
    await dictation.transcribe(audio, 'audio/webm')
    await dictation.transcribe(audio, 'audio/webm')
    expect(request.mock.calls.map(([url]) => String(url).replace('https://speech.example.com/v1', ''))).toEqual(['/audio/transcriptions', '/chat/completions', '/chat/completions'])
    expect((await readTranslationSpend(db)).map((row) => row.account)).toEqual(['own-server', 'own-server'])
    status = 401
    expect(await failureOf(dictation.transcribe(audio, 'audio/webm'))).toBe('dictation.refusedKey')
    status = 404
    expect(await failureOf(dictation.transcribe(audio, 'audio/webm'))).toBe('dictation.failed')
    expect(log).toHaveBeenLastCalledWith(expect.stringMatching(/chat-audio, HTTP 404, HTTP 404, HTTP 404 after/))
  })

  it('refuses what is not a recording it can send', async () => {
    const request = vi.fn(async () => answer())
    const dictation = new Dictation(async () => memoryDatabase(), { env: () => env, request })
    expect(await failureOf(dictation.transcribe(audio, 'video/webm'))).toBe('dictation.format')
    expect(await failureOf(dictation.transcribe('', 'audio/webm'))).toBe('dictation.empty')
    const long = Buffer.alloc(MAX_AUDIO_BYTES + 1).toString('base64')
    expect(await failureOf(dictation.transcribe(long, 'audio/webm'))).toBe('dictation.tooLong')
    expect(request).not.toHaveBeenCalled()
  })
})
