import { rmSync } from 'node:fs'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { serverFixture } from '../test/server.fixture.js'
import type { LiveEvent } from './dictation/live-model.js'
import { fail, notice } from './notice/notice.js'
import { setupFormOf, type LiveDictationRoutes } from './server-dictation.js'
import type { ServerDeps } from './server.js'

async function post(dictation: ServerDeps['dictation'], body: unknown) {
  const { server, base, publicDir, close } = await serverFixture({ dictation })
  onTestFinished(async () => {
    server.closeAllConnections()
    await close()
    rmSync(publicDir, { recursive: true, force: true })
  })
  const response = await fetch(`${base}/api/dictation/transcribe`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  return { status: response.status, body: (await response.json()) as { text?: string; notice?: { code: string } } }
}

describe('dictation/transcribe', () => {
  it('answers with the text of the recording', async () => {
    const calls: string[][] = []
    const answer = await post({ transcribe: async (audio, type) => (calls.push([audio, type]), 'Hallo Welt') }, { audio: 'AAAA', type: 'audio/webm' })
    expect(answer).toEqual({ status: 200, body: { text: 'Hallo Welt' } })
    expect(calls).toEqual([['AAAA', 'audio/webm']])
  })

  it('passes the speaker\'s languages and the recording\'s length on, ignoring malformed ones', async () => {
    const calls: unknown[] = []
    await post({ transcribe: async (_audio, _type, details) => (calls.push(details), '') }, { audio: 'AAAA', type: 'audio/mp4', languages: ['ru', 'en'], ms: 4200 })
    await post({ transcribe: async (_audio, _type, details) => (calls.push(details), '') }, { audio: 'AAAA', type: 'audio/mp4', languages: 'ru', ms: 'long' })
    expect(calls).toEqual([{ languages: ['ru', 'en'], ms: 4200 }, {}])
  })

  it('takes a recording bigger than the usual body limit', async () => {
    const audio = 'A'.repeat(1024 * 1024)
    const answer = await post({ transcribe: async (sent) => String(sent.length) }, { audio, type: 'audio/mp4' })
    expect(answer.body.text).toBe(String(audio.length))
  })

  it('passes the reason of a refusal on as a code', async () => {
    expect((await post({ transcribe: async () => { throw fail('dictation.quota', {}) } }, { audio: 'AAAA', type: 'audio/webm' })).body.notice?.code).toBe('dictation.quota')
    expect((await post(undefined, { audio: 'AAAA', type: 'audio/webm' })).body.notice?.code).toBe('dictation.off')
  })
})

/** The live dictation of the service, as the test drives it. */
class FakeLive implements LiveDictationRoutes {
  tell: (event: LiveEvent) => void = () => {}
  opened: unknown[] = []
  fed: unknown[][] = []
  closed: string[] = []
  constructor(private readonly atOnce: LiveEvent[] = []) {}
  open(...[details, device, tell]: Parameters<LiveDictationRoutes['open']>): string {
    this.opened.push([details, device])
    this.tell = tell
    for (const event of this.atOnce) tell(event)
    return 'live-1'
  }
  feed(id: string, _device: string | undefined, audio?: Buffer, stop?: boolean): boolean {
    this.fed.push([id, audio?.length, stop])
    return id === 'live-1'
  }
  close(id: string): void {
    this.closed.push(id)
  }
}

async function liveBench(dictationLive: LiveDictationRoutes | undefined) {
  const { server, base, publicDir, close, hub } = await serverFixture({ dictationLive })
  onTestFinished(async () => {
    server.closeAllConnections()
    await close()
    rmSync(publicDir, { recursive: true, force: true })
  })
  const send = (name: string, body: unknown, signal?: AbortSignal) =>
    fetch(`${base}/api/dictation/${name}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), ...(signal && { signal }) })
  return { send, hub }
}

const linesOf = async (response: Response) => (await response.text()).trim().split('\n').map((line) => JSON.parse(line) as LiveEvent)

describe('the form of Settings → Dictation (BTN-2379)', () => {
  it('is taken by its card and choice; what is not one is refused', () => {
    expect(setupFormOf({ card: 'live', mode: 'google', key: 'k' })).toMatchObject({ card: 'live', mode: 'google', key: 'k', force: false })
    expect(setupFormOf({ card: 'recording', mode: 'own', url: 'u', model: 'm', force: true })).toEqual({ card: 'recording', mode: 'own', url: 'u', key: '', model: 'm', force: true })
    expect(setupFormOf({ card: 'live', mode: 'own', url: 'u', model: 'm' })).toMatchObject({ card: 'live', mode: 'own', url: 'u', key: '', model: 'm' })
    for (const body of [{}, { card: 'live', mode: 'classifier' }, { card: 'recording', mode: 'google' }, { card: 'live' }]) expect(() => setupFormOf(body)).toThrow()
  })
})

describe('dictation/live and dictation/audio (BTN-1532)', () => {
  it('names the dictation first, then sends each event as a line and closes with the last one', async () => {
    const live = new FakeLive()
    const { send } = await liveBench(live)
    const response = await send('live', { words: ['Demo', 7], languages: ['ru', 'en'] })
    expect(response.headers.get('cache-control')).toContain('no-transform')
    live.tell({ type: 'interim', text: 'раз' })
    live.tell({ type: 'final', text: 'раз\nдва' })
    live.tell({ type: 'end' })
    expect(await linesOf(response)).toEqual([{ type: 'start', id: 'live-1' }, { type: 'interim', text: 'раз' }, { type: 'final', text: 'раз\nдва' }, { type: 'end' }])
    expect(live.opened).toEqual([[{ words: ['Demo'], languages: ['ru', 'en'] }, undefined]])
    await vi.waitFor(() => expect(live.closed).toEqual(['live-1']))
  })

  it('names it first even when the refusal came at once', async () => {
    const end: LiveEvent = { type: 'end', notice: notice('dictation.liveQuota', {}) }
    const { send } = await liveBench(new FakeLive([end]))
    expect(await linesOf(await send('live', {}))).toEqual([{ type: 'start', id: 'live-1' }, end])
  })

  it('lets the dictation go when the page leaves, and when its device is signed out', async () => {
    const live = new FakeLive()
    const { send, hub } = await liveBench(live)
    const gone = new AbortController()
    await send('live', {}, gone.signal)
    gone.abort()
    await vi.waitFor(() => expect(live.closed).toEqual(['live-1']))
    const second = await send('live', {})
    hub.closeAll()
    await second.text()
    await vi.waitFor(() => expect(live.closed).toHaveLength(2))
  })

  it('takes the sound and the stop, ten seconds in one post, and says when the dictation is over', async () => {
    const live = new FakeLive()
    const { send } = await liveBench(live)
    const audio = Buffer.alloc(320_000).toString('base64')
    expect(await (await send('audio', { id: 'live-1', audio })).json()).toEqual({})
    expect(await (await send('audio', { id: 'live-1', stop: true })).json()).toEqual({})
    expect(await (await send('audio', { id: 'gone', stop: true })).json()).toEqual({ gone: true })
    expect(live.fed).toEqual([['live-1', 320_000, false], ['live-1', undefined, true], ['gone', undefined, true]])
  })

  it('refuses half a sample and a service without live dictation', async () => {
    const { send } = await liveBench(new FakeLive())
    expect((await send('audio', { id: 'live-1', audio: Buffer.alloc(3).toString('base64') })).status).toBe(400)
    const { send: without } = await liveBench(undefined)
    expect(((await (await without('live', {})).json()) as { notice: { code: string } }).notice.code).toBe('dictation.off')
  })
})
