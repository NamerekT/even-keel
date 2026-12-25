import { createServer, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDown, AppUp } from '../../src/browser/app-call.js'
import { HubLine } from './hub-line.js'

const PRESENCE: AppUp = { kind: 'presence', locked: false, front: true, idleMs: 0, chats: [] }
const answerOf = (id: string): AppUp => ({ kind: 'answer', id, reply: {}, tabs: [], files: [] })

describe('HubLine', () => {
  let hub: string
  let lines: ServerResponse[]
  let asked: string[]
  let said: AppUp[]
  let heard: AppDown[]
  let line: HubLine
  /** What the hub does with a say. */
  let takes: (up: AppUp) => { status: number; body: object }
  /** The status of the next lines. */
  let opens: number
  let stop: () => Promise<void>

  const tell = (down: AppDown, at = lines.length - 1) => lines[at]!.write(`${JSON.stringify(down)}\n`)
  const lineUp = async (count = 1) => {
    await vi.waitFor(() => expect(lines).toHaveLength(count))
    tell({ kind: 'hello', fresh: count === 1 })
    await vi.waitFor(() => expect(heard.filter(({ kind }) => kind === 'hello')).toHaveLength(count))
  }

  beforeEach(async () => {
    ;[lines, asked, said, heard, opens] = [[], [], [], [], 200]
    takes = () => ({ status: 200, body: {} })
    const server = createServer((request, response) => {
      asked.push(request.url!)
      if (request.method === 'GET') {
        if (opens !== 200) return void response.writeHead(opens).end()
        response.writeHead(200).flushHeaders()
        return void lines.push(response)
      }
      let body = ''
      request.on('data', (chunk: Buffer) => (body += chunk.toString()))
      request.on('end', () => {
        const up = JSON.parse(body) as AppUp
        const { status, body: answer } = takes(up)
        if (status === 200) said.push(up)
        response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(answer))
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    hub = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    stop = () => {
      server.closeAllConnections()
      return new Promise((resolve) => server.close(() => resolve()))
    }
    line = new HubLine({ ask: (url, init) => fetch(url, init), heard: (down) => heard.push(down), log: () => {}, retriesMs: [10], quietMs: 300 })
  })
  afterEach(async () => {
    line.to(null)
    await stop()
  })

  it('names the app and hears the hub, a word cut in pieces too', async () => {
    line.to(hub)
    await lineUp()
    const word = JSON.stringify({ kind: 'close', machine: 'm', scope: { project: 'p', task: 'ABC-1' }, name: 'вкладка' })
    const bytes = Buffer.from(`${word}\n${JSON.stringify({ kind: 'ping' })}\n`)
    const cut = bytes.indexOf('вкладка') + 1
    lines[0]!.write(bytes.subarray(0, cut))
    await new Promise((resolve) => setTimeout(resolve, 20))
    lines[0]!.write(bytes.subarray(cut))
    await vi.waitFor(() => expect(heard).toHaveLength(2))
    expect(heard[1]).toMatchObject({ kind: 'close', name: 'вкладка' })
    expect(asked[0]).toBe(`/api/app/line?app=${line.id}&live=1`)
  })

  it('says one thing after another, and only the newest of the presence', async () => {
    line.to(hub)
    line.say(PRESENCE)
    line.say({ ...PRESENCE, front: false })
    line.say(answerOf('one'))
    line.say(answerOf('two'))
    await vi.waitFor(() => expect(lines).toHaveLength(1))
    expect(said).toEqual([])
    tell({ kind: 'hello', fresh: false })
    await vi.waitFor(() => expect(said).toHaveLength(3))
    expect(said).toEqual([{ ...PRESENCE, front: false }, answerOf('one'), answerOf('two')])
  })

  it('comes back after a broken line with what was not said', async () => {
    line.to(hub)
    await lineUp()
    takes = () => ({ status: 502, body: {} })
    line.say(answerOf('one'))
    lines[0]!.destroy()
    await vi.waitFor(() => expect(lines).toHaveLength(2))
    takes = () => ({ status: 200, body: {} })
    tell({ kind: 'hello', fresh: false })
    await vi.waitFor(() => expect(said).toEqual([answerOf('one')]))
  })

  it('gives up a line that went silent', async () => {
    line.to(hub)
    await lineUp()
    await vi.waitFor(() => expect(lines).toHaveLength(2), { timeout: 3_000 })
  })

  it('forgets the answers of a hub that no longer knows the app', async () => {
    line.to(hub)
    await lineUp()
    takes = () => ({ status: 200, body: { gone: true } })
    line.say(answerOf('one'))
    line.say(answerOf('two'))
    await vi.waitFor(() => expect(lines).toHaveLength(2))
    takes = () => ({ status: 200, body: {} })
    said = []
    tell({ kind: 'hello', fresh: true })
    line.say(PRESENCE)
    await vi.waitFor(() => expect(said).toEqual([PRESENCE]))
  })

  it('leaves out what the hub refuses', async () => {
    line.to(hub)
    await lineUp()
    takes = (up) => (up.kind === 'answer' && up.id === 'one' ? { status: 400, body: {} } : { status: 200, body: {} })
    line.say(answerOf('one'))
    line.say(answerOf('two'))
    await vi.waitFor(() => expect(said).toEqual([answerOf('two')]))
  })

  it('asks again where nobody is signed in yet, at once when told to', async () => {
    opens = 401
    line = new HubLine({ ask: (url, init) => fetch(url, init), heard: (down) => heard.push(down), log: () => {}, retriesMs: [60_000] })
    line.to(hub)
    await vi.waitFor(() => expect(asked).toHaveLength(1))
    opens = 200
    await new Promise((resolve) => setTimeout(resolve, 50))
    line.anew()
    await vi.waitFor(() => expect(lines).toHaveLength(1))
  })

  it('leaves the hub for another', async () => {
    line.to(hub)
    await lineUp()
    line.say(PRESENCE)
    line.to(null)
    await vi.waitFor(() => expect(lines[0]!.destroyed).toBe(true))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(lines).toHaveLength(1)
  })
})
