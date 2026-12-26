import { createServer, request as httpRequest, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { HookAnswer, HookRequest } from '../link/protocol.js'
import { HookReceiver } from './hook-receiver.js'

interface Reply {
  status: number
  body: string
  type: string | undefined
}

const receivers: HookReceiver[] = []
const blockers: Server[] = []

afterEach(async () => {
  await Promise.all(receivers.splice(0).map((receiver) => receiver.close()))
  await Promise.all(blockers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))))
})

async function started(
  forward: (request: HookRequest) => Promise<HookAnswer | undefined>,
  logs: string[] = [],
  port = 0,
): Promise<{ receiver: HookReceiver; port: number }> {
  const receiver = new HookReceiver({ forward, account: () => ({ folders: ['work'] }), log: (line) => logs.push(line) })
  receivers.push(receiver)
  const address = await receiver.start(port)
  return { receiver, port: address.port }
}

function ask(port: number, method: string, path: string, options: { body?: string; headers?: Record<string, string> } = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const sent = httpRequest({ host: '127.0.0.1', port, method, path, headers: options.headers }, (response) => {
      const chunks: Buffer[] = []
      response.on('data', (chunk: Buffer) => chunks.push(chunk))
      response.on('end', () =>
        resolve({ status: response.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8'), type: response.headers['content-type'] }),
      )
    })
    sent.on('error', reject)
    sent.end(options.body)
  })
}

describe('HookReceiver', () => {
  it("carries a hook's route with its body and gives the hub's answer back", async () => {
    const asked: HookRequest[] = []
    const { port } = await started(async (request) => {
      asked.push(request)
      return { status: 201, body: '{"ok":true}' }
    })
    const reply = await ask(port, 'POST', '/api/sessions/s%201/check?turn=2', { body: '{"tool":"Edit"}' })
    expect(asked).toEqual([{ method: 'POST', path: '/api/sessions/s%201/check?turn=2', body: '{"tool":"Edit"}' }])
    expect(reply).toMatchObject({ status: 201, body: '{"ok":true}' })
    expect(reply.type).toContain('application/json')
  })

  it('sends no body for a GET route and answers an empty answer without one', async () => {
    const asked: HookRequest[] = []
    const { port } = await started(async (request) => {
      asked.push(request)
      return { status: 204, body: '' }
    })
    const reply = await ask(port, 'GET', '/api/projects/BTN/calibration')
    expect(asked).toEqual([{ method: 'GET', path: '/api/projects/BTN/calibration' }])
    expect(reply).toMatchObject({ status: 204, body: '' })
  })

  it('answers 503 at once while the hub is not reachable', async () => {
    const { port } = await started(async () => undefined)
    const reply = await ask(port, 'GET', '/api/sessions/s1/checkpoint')
    expect(reply.status).toBe(503)
    expect(JSON.parse(reply.body)).toEqual({ error: 'the hub is not reachable' })
  })

  it('refuses a path that is no route of the hooks and does not carry it', async () => {
    const asked: HookRequest[] = []
    const { port } = await started(async (request) => {
      asked.push(request)
      return { status: 200, body: '{}' }
    })
    expect((await ask(port, 'GET', '/api/config')).status).toBe(404)
    expect((await ask(port, 'GET', '/api/sessions/s1/mail')).status).toBe(404)
    expect(asked).toEqual([])
  })

  it('turns away a request with an Origin or a host that is no loopback', async () => {
    const asked: HookRequest[] = []
    const { port } = await started(async (request) => {
      asked.push(request)
      return { status: 200, body: '{}' }
    })
    expect((await ask(port, 'GET', '/api/sessions/s1/note', { headers: { origin: 'https://example.com' } })).status).toBe(403)
    expect((await ask(port, 'GET', '/api/sessions/s1/note', { headers: { host: 'example.com' } })).status).toBe(403)
    expect((await ask(port, 'GET', '/api/state', { headers: { origin: 'https://example.com' } })).status).toBe(403)
    expect(asked).toEqual([])
  })

  it("answers /api/state with the machine's accounts only", async () => {
    const { port } = await started(async () => ({ status: 200, body: '{"hub":true}' }))
    const reply = await ask(port, 'GET', '/api/state?fresh=1')
    expect(reply.status).toBe(200)
    expect(JSON.parse(reply.body)).toEqual({ account: { folders: ['work'] } })
  })

  it('refuses a body over 1 MiB', async () => {
    const asked: HookRequest[] = []
    const { port } = await started(async (request) => {
      asked.push(request)
      return { status: 200, body: '{}' }
    })
    const reply = await ask(port, 'POST', '/api/sessions/s1/mail', { body: 'x'.repeat(1024 * 1024 + 1) }).catch(() => ({ status: 413 }))
    expect(reply.status).toBe(413)
    expect(asked).toEqual([])
  })

  it('listens on a free port when the given one is taken', async () => {
    const blocker = createServer()
    blockers.push(blocker)
    await new Promise<void>((resolve) => blocker.listen(0, '127.0.0.1', resolve))
    const taken = (blocker.address() as AddressInfo).port
    const logs: string[] = []
    const { receiver, port } = await started(async () => ({ status: 200, body: '{}' }), logs, taken)
    expect(port).not.toBe(taken)
    expect(receiver.address).toEqual({ host: '127.0.0.1', port })
    expect(logs.join('\n')).toContain(`port ${taken} is taken`)
    expect((await ask(port, 'GET', '/api/state')).status).toBe(200)
  })

  it('has no address before it listens', () => {
    const receiver = new HookReceiver({ forward: async () => undefined, account: () => ({}), log: () => {} })
    expect(() => receiver.address).toThrow()
  })

  // BTN-1506: the hub cannot know a machine's inboxes, so the machine says whether it wants a session's again.
  it("asks a mail hook for its inbox by the machine's own inboxes, whatever the hub said", async () => {
    const known = new Set(['known'])
    const answers: Record<string, string> = { known: '{"message":null,"inbox":true}', lost: '{"message":"hi"}', gone: '' }
    const receiver = new HookReceiver({
      forward: async (request) => {
        const id = /sessions\/([^/]+)\//.exec(request.path)![1]!
        return id === 'gone' ? { status: 404, body: '' } : { status: 200, body: answers[id]! }
      },
      account: () => ({}),
      inboxWanted: (id) => !known.has(id),
      log: () => {},
    })
    receivers.push(receiver)
    const { port } = await receiver.start(0)
    const mail = (id: string) => ask(port, 'POST', `/api/sessions/${id}/mail`, { body: '{"event":"PreToolUse"}' })
    expect(JSON.parse((await mail('known')).body)).toEqual({ message: null })
    expect(JSON.parse((await mail('lost')).body)).toEqual({ message: 'hi', inbox: true })
    expect((await mail('gone')).status).toBe(404)
  })

  // BTN-1769: the machine's own monitor puts the call to the user, so the machine's own approvals hold it.
  it("answers a permission hook by the machine's own approvals and never carries it to the hub", async () => {
    const forwarded: HookRequest[] = []
    const polled: unknown[][] = []
    const receiver = new HookReceiver({
      forward: async (request) => {
        forwarded.push(request)
        return { status: 200, body: '{"decision":{"behavior":"allow"}}' }
      },
      account: () => ({}),
      permission: (sessionId, tool, input, since) => {
        polled.push([sessionId, tool, input, since])
        return sessionId === 'chat' ? null : sessionId === 'task' ? { behavior: 'deny', message: 'no' } : undefined
      },
      log: () => {},
    })
    receivers.push(receiver)
    const { port } = await receiver.start(0)
    const poll = (id: string, body = '{"tool":"Bash","input":{"command":"rm a"},"since":5}') => ask(port, 'POST', `/api/sessions/${id}/permission`, { body })
    expect(JSON.parse((await poll('chat')).body)).toEqual({ decision: null })
    expect(JSON.parse((await poll('task')).body)).toEqual({ decision: { behavior: 'deny', message: 'no' } })
    expect((await poll('hand')).status).toBe(404)
    expect((await poll('chat', '{"tool":"Bash","input":[],"since":5}')).status).toBe(400)
    expect(polled[0]).toEqual(['chat', 'Bash', { command: 'rm a' }, 5])
    expect(forwarded).toEqual([])
  })

  it('answers the shell hook on a second full test run here, and with a 404 on a machine that cannot (BTN-2423)', async () => {
    const asked: unknown[][] = []
    const forward = vi.fn(async () => undefined)
    const running = { id: 'b1', since: '2026-01-01T12:00:00.000Z', others: false }
    const receiver = new HookReceiver({ forward, account: () => ({}), testRun: async (...args) => (asked.push(args), args[0] === 'task' ? running : null), log: () => {} })
    const older = new HookReceiver({ forward, account: () => ({}), log: () => {} })
    receivers.push(receiver, older)
    const { port } = await receiver.start(0)
    const tests = (id: string, body = '{"command":"npm test","cwd":"/abc"}', at = port) => ask(at, 'POST', `/api/sessions/${id}/tests`, { body })
    expect(JSON.parse((await tests('task')).body)).toEqual({ running })
    expect(JSON.parse((await tests('other')).body)).toEqual({ running: null })
    expect((await tests('task', '{"command":"npm test"}')).status).toBe(400)
    expect(asked[0]).toEqual(['task', 'npm test', '/abc'])
    expect((await tests('task', undefined, (await older.start(0)).port)).status).toBe(404)
    expect(forward).not.toHaveBeenCalled()
  })

  it('answers here which of the named HTML files no tab shows, and with a 404 on a machine that cannot (BTN-2574)', async () => {
    const asked: unknown[][] = []
    const forward = vi.fn(async () => undefined)
    const page = { path: '/work/a.html', file: 'a.html' }
    const receiver = new HookReceiver({ forward, account: () => ({}), unshownPages: async (...args) => (asked.push(args), [page]), log: () => {} })
    const older = new HookReceiver({ forward, account: () => ({}), log: () => {} })
    receivers.push(receiver, older)
    const { port } = await receiver.start(0)
    const pages = (body: string, at = port) => ask(at, 'POST', '/api/sessions/chat/pages', { body })
    expect(JSON.parse((await pages('{"files":["/work/a.html"]}')).body)).toEqual({ pages: [page] })
    expect(asked).toEqual([['chat', ['/work/a.html']]])
    expect((await pages('{"files":[1]}')).status).toBe(400)
    expect((await pages('not JSON')).status).toBe(400)
    expect((await pages('{"files":[]}', (await older.start(0)).port)).status).toBe(404)
    expect(forward).not.toHaveBeenCalled()
  })

  // BTN-1888: the machine's update process asks its keep-warm ahead of the stop here, never the hub.
  it('answers the keep-warm ask ahead of a stop once the machine is done with it', async () => {
    const forwarded: HookRequest[] = []
    const asked: number[] = []
    const receiver = new HookReceiver({
      forward: async (request) => void forwarded.push(request),
      account: () => ({}),
      warmAhead: async (ms) => void asked.push(ms),
      log: () => {},
    })
    receivers.push(receiver)
    const { port } = await receiver.start(0)
    const warm = (body: string) => ask(port, 'POST', '/api/updates/warm', { body })
    expect((await warm('{"ms":240000}')).status).toBe(204)
    expect((await warm('{"ms":"soon"}')).status).toBe(400)
    expect((await warm('not json')).status).toBe(400)
    expect(asked).toEqual([240_000])
    expect(forwarded).toEqual([])
  })

  it('has no keep-warm ask where the machine gives none', async () => {
    const { port } = await started(async () => ({ status: 200, body: '' }))
    expect((await ask(port, 'POST', '/api/updates/warm', { body: '{"ms":240000}' })).status).toBe(404)
  })
})
