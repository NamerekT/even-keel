import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { LiveEvent } from '../../../src/dictation/live-model.js'
import { openDictation } from './dictation.js'

type Sent = { id?: string; audio?: string; stop?: boolean; words?: string[] }

/** The service: the test writes the stream and answers each post of sound by hand. */
function bench() {
  let stream!: ReadableStreamDefaultController<Uint8Array>
  const opened: Sent[] = []
  const posts: Array<{ body: Sent; answer: (value: object, status?: number) => void; fail: (error: unknown) => void }> = []
  const events: LiveEvent[] = []
  const send = vi.fn((path: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Sent
    if (path === '/api/dictation/live') {
      opened.push(body)
      return Promise.resolve(new Response(new ReadableStream<Uint8Array>({ start: (controller) => void (stream = controller) })))
    }
    return new Promise<Response>((resolve, reject) => {
      posts.push({ body, answer: (value, status = 200) => resolve(new Response(JSON.stringify(value), { status })), fail: reject })
    })
  }) as unknown as typeof fetch
  const talk = openDictation({ words: ['Demo'], languages: ['ru'], onEvent: (event) => events.push(event), send })
  const line = (text: string) => stream.enqueue(new TextEncoder().encode(text))
  return { talk, opened, posts, events, line, tell: (event: LiveEvent) => line(`${JSON.stringify(event)}\n`), broken: () => stream.error(new TypeError('network')), closed: () => stream.close() }
}

const sound = (value: number) => new Uint8Array([value, 0])
const settle = () => vi.advanceTimersByTimeAsync(0)

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

it('keeps the sound until the dictation has its name, then sends it a post at a time, in order', async () => {
  const { talk, opened, posts, tell } = bench()
  talk.hear(sound(1))
  talk.hear(sound(2))
  await settle()
  expect(opened).toEqual([{ words: ['Demo'], languages: ['ru'] }])
  expect(posts).toHaveLength(0)
  tell({ type: 'start', id: 'live-1' })
  await settle()
  expect(posts.map(({ body }) => body)).toEqual([{ id: 'live-1', audio: btoa('\x01\0\x02\0') }])
  talk.hear(sound(3))
  talk.hear(sound(4))
  talk.stop()
  await settle()
  expect(posts).toHaveLength(1)
  posts[0]!.answer({})
  await settle()
  expect(posts[1]!.body).toEqual({ id: 'live-1', audio: btoa('\x03\0\x04\0'), stop: true })
})

it('gives the words as they come, a line cut in two included, and the end once', async () => {
  const { talk, posts, events, tell, line, closed } = bench()
  await settle()
  tell({ type: 'start', id: 'live-1' })
  line('{"type":"interim","te')
  await settle()
  expect(events).toEqual([])
  line('xt":"раз"}\n{"type":"final","text":"Раз."}\n')
  talk.stop()
  await settle()
  expect(posts[0]!.body).toEqual({ id: 'live-1', stop: true })
  tell({ type: 'end' })
  closed()
  await settle()
  expect(events).toEqual([{ type: 'interim', text: 'раз' }, { type: 'final', text: 'Раз.' }, { type: 'end' }])
})

it('ends with a lost link when the stream breaks or a post fails', async () => {
  const lost = { type: 'end', notice: expect.objectContaining({ code: 'request.noAnswer' }) }
  const first = bench()
  await settle()
  first.broken()
  await settle()
  expect(first.events).toEqual([lost])

  const second = bench()
  await settle()
  second.tell({ type: 'start', id: 'live-1' })
  second.talk.hear(sound(1))
  await settle()
  second.posts[0]!.fail(new TypeError('network'))
  await settle()
  expect(second.events).toEqual([lost])
})

it('waits for the last line of a dictation the service has ended, but not for ever', async () => {
  const { talk, posts, events, tell } = bench()
  await settle()
  tell({ type: 'start', id: 'live-1' })
  talk.hear(sound(1))
  await settle()
  posts[0]!.answer({ gone: true })
  await settle()
  talk.hear(sound(2))
  await vi.advanceTimersByTimeAsync(2_900)
  expect(posts).toHaveLength(1)
  expect(events).toEqual([])
  await vi.advanceTimersByTimeAsync(200)
  expect(events).toEqual([{ type: 'end', notice: expect.objectContaining({ code: 'request.noAnswer' }) }])
})

it('says nothing more once the page has closed it', async () => {
  const { talk, events, tell } = bench()
  await settle()
  tell({ type: 'start', id: 'live-1' })
  talk.close()
  tell({ type: 'interim', text: 'late' })
  await settle()
  expect(events).toEqual([])
})
