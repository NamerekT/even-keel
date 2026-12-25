import { createHash } from 'node:crypto'
import { createServer, request, type IncomingMessage, type OutgoingHttpHeaders, type Server } from 'node:http'
import { connect, createServer as listenRaw, type AddressInfo, type Socket } from 'node:net'
import type { Duplex } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Addresses } from './addresses.js'
import { serveLocal } from './local-door.js'
import { LocalProxy } from './local-proxy.js'

const listen = (server: Server) => new Promise<number>((resolve) => server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port)))
const shut = (server: Server) => new Promise<void>((resolve) => {
  server.close(() => resolve())
  server.closeAllConnections()
})

/** Real sockets: `http2` over a stream of plain JavaScript fails inside Node when writes overlap. */
const socketPair = () => new Promise<[Socket, Socket]>((resolve, reject) => {
  const server = listenRaw().once('error', reject)
  server.listen(0, '127.0.0.1', () => {
    const here = connect((server.address() as AddressInfo).port, '127.0.0.1').on('error', () => {})
    server.once('connection', (there) => {
      server.close()
      resolve([here, there.on('error', () => {})])
    })
  })
})

describe('the localhost of the machine for a tab in the app', () => {
  let site: Server
  let keel: Server
  let ports: { site: number; keel: number }
  let proxy: LocalProxy
  let tunnels: Duplex[]
  let opening: Error | undefined

  beforeEach(async () => {
    site = createServer((asked, answer) => {
      if (asked.url === '/echo') return void asked.pipe(answer.writeHead(201, 'Made', { 'set-cookie': ['a=1', 'b=2'], 'x-host': asked.headers.host, 'x-proxy': String(asked.headers['proxy-authorization']) }))
      answer.end('x'.repeat(asked.url === '/large' ? 3_000_000 : 5))
    })
    site.on('upgrade', (asked: IncomingMessage, socket: Duplex) => {
      const accept = createHash('sha1').update(`${asked.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')
      socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`)
      socket.on('error', () => {}).on('data', (chunk: Buffer) => socket.write(chunk)).on('end', () => socket.end())
    })
    keel = createServer((_, answer) => answer.end('the hub'))
    ports = { site: await listen(site), keel: await listen(keel) }
    const addresses = new Addresses({ ports: () => [ports.keel], urls: () => [] })
    tunnels = []
    opening = undefined
    proxy = new LocalProxy(async () => {
      if (opening !== undefined) throw opening
      const [here, there] = await socketPair()
      tunnels.push(there)
      serveLocal(there, addresses)
      return here
    })
  })
  afterEach(async () => {
    await proxy.close()
    await Promise.all([shut(site), shut(keel)])
  })

  const auth = () => `Basic ${Buffer.from(`${proxy.user}:${proxy.password}`).toString('base64')}`
  const ask = async (url: string, { method = 'GET', body = '', headers = { 'proxy-authorization': auth() } as OutgoingHttpHeaders } = {}) => {
    const port = await proxy.port()
    return new Promise<{ status: number; text: string; headers: IncomingMessage['headers'] }>((resolve, reject) => {
      request({ host: '127.0.0.1', port, path: url, method, headers: { host: new URL(url).host, ...headers } }, (response) => {
        let text = ''
        response.setEncoding('utf8').on('data', (chunk: string) => (text += chunk)).on('end', () => resolve({ status: response.statusCode!, text, headers: response.headers }))
      }).on('error', reject).end(body)
    })
  }
  const connectTo = async (authority: string, headers: OutgoingHttpHeaders = { 'proxy-authorization': auth() }) => {
    const port = await proxy.port()
    return new Promise<{ status: number; socket: Duplex }>((resolve, reject) => {
      request({ host: '127.0.0.1', port, method: 'CONNECT', path: authority, headers }).on('connect', (response, socket) => resolve({ status: response.statusCode!, socket })).on('error', reject).end()
    })
  }

  it('carries a request and its answer whole, by one tunnel', async () => {
    const answer = await ask(`http://localhost:${ports.site}/echo`, { method: 'POST', body: 'hello' })
    expect(answer).toMatchObject({ status: 201, text: 'hello' })
    expect(answer.headers).toMatchObject({ 'set-cookie': ['a=1', 'b=2'], 'x-host': `localhost:${ports.site}`, 'x-proxy': 'undefined' })
    const many = await Promise.all(Array.from({ length: 8 }, (_, at) => ask(`http://${at % 2 === 0 ? 'app.localhost' : '127.0.0.1'}:${ports.site}/large`)))
    expect(many.map(({ text }) => text.length)).toEqual(Array(8).fill(3_000_000))
    expect(tunnels).toHaveLength(1)
  })

  it('carries a WebSocket both ways', async () => {
    const { status, socket } = await connectTo(`localhost:${ports.site}`)
    expect(status).toBe(200)
    let heard = ''
    socket.on('data', (chunk: Buffer) => (heard += chunk.toString()))
    socket.write(`GET /hot HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: abc\r\n\r\n`)
    await vi.waitFor(() => expect(heard).toContain('101 Switching Protocols'))
    socket.write('changed')
    await vi.waitFor(() => expect(heard).toContain('changed'))
    socket.destroy()
  })

  it('opens nothing without the password', async () => {
    expect((await ask(`http://localhost:${ports.site}/`, { headers: {} })).status).toBe(407)
    expect((await ask(`http://localhost:${ports.site}/`, { headers: { 'proxy-authorization': 'Basic eDp5' } })).status).toBe(407)
    expect((await connectTo(`localhost:${ports.site}`, {})).status).toBe(407)
    expect(tunnels).toEqual([])
  })

  it.each([
    ['Even Keel itself', () => `localhost:${ports.keel}`],
    ['another computer', () => 'example.com:80'],
    ['the metadata of a cloud', () => '169.254.169.254:80'],
    ['nobody', () => 'localhost:1'],
  ])('does not lead to %s', async (_, authority) => {
    expect((await connectTo(authority())).status).toBe(502)
    expect((await ask(`http://${authority()}/`)).status).toBe(502)
  })

  it('ends a connection the site broke off, and the machine lives on', async () => {
    const breaks = listenRaw((socket) => socket.on('error', () => {}).once('data', () => socket.resetAndDestroy()))
    await new Promise<void>((resolve) => breaks.listen(0, '127.0.0.1', resolve))
    const thrown: unknown[] = []
    const caught = (error: unknown) => void thrown.push(error)
    process.prependListener('uncaughtException', caught)
    try {
      const { status, socket } = await connectTo(`127.0.0.1:${(breaks.address() as AddressInfo).port}`)
      expect(status).toBe(200)
      const over = new Promise((resolve) => socket.on('error', () => {}).once('close', resolve))
      socket.resume().write('hello')
      await over
      expect((await ask(`http://localhost:${ports.site}/`)).text).toBe('xxxxx')
      expect(tunnels).toHaveLength(1)
      expect(thrown).toEqual([])
    } finally {
      process.off('uncaughtException', caught)
      breaks.close()
    }
  })

  it('makes another tunnel after one broke, and says so while there is none', async () => {
    await ask(`http://localhost:${ports.site}/`)
    tunnels[0]!.destroy()
    opening = new Error('the hub is away')
    await vi.waitFor(async () => expect((await ask(`http://localhost:${ports.site}/`)).status).toBe(502))
    opening = undefined
    expect((await ask(`http://localhost:${ports.site}/`)).text).toBe('xxxxx')
    expect(tunnels).toHaveLength(2)
  })

  it('goes over a new tunnel once the way there is another', async () => {
    await ask(`http://localhost:${ports.site}/`)
    proxy.anew()
    expect((await ask(`http://localhost:${ports.site}/`)).text).toBe('xxxxx')
    expect(tunnels).toHaveLength(2)
    await vi.waitFor(() => expect(tunnels[0]!.destroyed).toBe(true))
  })
})
