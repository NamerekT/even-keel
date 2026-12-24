import { describe, expect, it, vi } from 'vitest'
import { askSpeech, WAYS } from './ask.js'

const recording = { audio: Buffer.from('fake opus bytes').toString('base64'), format: 'audio/webm', prompt: 'Transcribe.' }
const server = { url: 'https://speech.example.com/v1', key: 'fake-key', model: 'speech-model', ways: WAYS }
const signal = AbortSignal.timeout(60_000)
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const reply = (content: unknown) => json({ model: 'speech-model', choices: [{ message: { content } }], usage: { prompt_tokens: 50, completion_tokens: 5 } })

/** Answers by the path, and by the kind of sound for a chat. */
function speechServer(answers: Partial<Record<'transcriptions' | 'audio' | 'file', () => Response>>) {
  const asked: string[] = []
  const request = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const way = String(url).endsWith('/audio/transcriptions') ? 'transcriptions' : JSON.parse(init!.body as string).messages[1].content[0].type === 'file' ? 'file' : 'audio'
    asked.push(way)
    return answers[way]?.() ?? json({ error: { message: 'not supported' } }, 400)
  })
  return { asked, request }
}

describe('the ways a server takes a recording', () => {
  it('asks a recogniser with a file named by its format', async () => {
    const { asked, request } = speechServer({ transcriptions: () => json({ text: ' Hello. ', usage: { type: 'tokens', input_tokens: 30, output_tokens: 4 } }) })
    const heard = await askSpeech(server, recording, { request, signal })
    expect(heard).toEqual({ ok: true, way: 'transcriptions', text: 'Hello.', usage: [{ model: 'speech-model', input: 30, output: 4, cacheRead: 0, cacheWrite: 0 }] })
    expect(asked).toEqual(['transcriptions'])
    const [url, init] = request.mock.calls[0]!
    expect(url).toBe('https://speech.example.com/v1/audio/transcriptions')
    expect(init!.headers).toEqual({ authorization: 'Bearer fake-key' })
    const form = init!.body as FormData
    const file = form.get('file') as File
    expect([file.name, file.type, await file.text()]).toEqual(['recording.webm', 'audio/webm', 'fake opus bytes'])
    expect([form.get('model'), form.get('response_format')]).toEqual(['speech-model', 'json'])
  })

  it('goes on to a chat with sound, then with a file, while the server refuses', async () => {
    const { asked, request } = speechServer({ file: () => reply('Hello.') })
    expect(await askSpeech(server, recording, { request, signal })).toMatchObject({ ok: true, way: 'file', text: 'Hello.' })
    expect(asked).toEqual(['transcriptions', 'audio', 'file'])
    expect(JSON.parse(request.mock.calls[1]![1]!.body as string).messages[1].content).toEqual([{ type: 'input_audio', input_audio: { data: recording.audio, format: 'webm' } }])
  })

  it('names an MP3 as the servers do', async () => {
    const { request } = speechServer({ audio: () => reply('Hello.') })
    await askSpeech(server, { ...recording, format: 'audio/mpeg' }, { request, signal })
    expect(((request.mock.calls[0]![1]!.body as FormData).get('file') as File).name).toBe('recording.mp3')
    expect(JSON.parse(request.mock.calls[1]![1]!.body as string).messages[1].content[0].input_audio.format).toBe('mp3')
  })

  it('takes a server without a key: no authorization goes', async () => {
    const { request } = speechServer({ transcriptions: () => json({ text: 'Hello.' }) })
    const { key: _, ...open } = server
    await askSpeech(open, recording, { request, signal })
    expect(request.mock.calls[0]![1]!.headers).toEqual({})
  })

  it.each([401, 403, 429])('stops at HTTP %i: no other way changes it', async (status) => {
    const { asked, request } = speechServer({ transcriptions: () => json({}, status) })
    expect(await askSpeech(server, recording, { request, signal })).toEqual({ ok: false, refusals: [{ why: 'status', status }], usage: [] })
    expect(asked).toHaveLength(1)
  })

  it('stops when nobody answers', async () => {
    const request = vi.fn(async () => Promise.reject(new TypeError('fetch failed')))
    expect(await askSpeech(server, recording, { request, signal })).toEqual({ ok: false, refusals: [{ why: 'network', detail: 'fetch failed' }], usage: [] })
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('refuses a text that shows the sound was not heard, and counts what it cost', async () => {
    const { request } = speechServer({ audio: () => reply('I cannot listen to recordings.'), file: () => reply('Hello.') })
    const heard = await askSpeech(server, recording, { request, signal, accept: (text) => text === 'Hello.' })
    expect(heard).toMatchObject({ ok: true, way: 'file' })
    expect(heard.usage).toHaveLength(2)
  })
})
