import { createHash } from 'node:crypto'
import { createServer, request, type IncomingMessage, type OutgoingHttpHeaders, type Server } from 'node:http'
import { connect as overHttp2, performServerHandshake } from 'node:http2'
import { connect, createServer as listenRaw, type AddressInfo, type Socket } from 'node:net'
import type { Duplex } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Addresses } from './addresses.js'
import { join, serveLocal } from './local-door.js'
import { LocalProxy, MACHINE_HEADER } from './local-proxy.js'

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
    proxy.asks(new URL('http://localhost/'), 'server')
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

  // The proxy resets the stream of each request, and a dev server's page asks for each module by itself.
  it('keeps the tunnel through resets of thousands of streams', async () => {
    const [here, there] = await socketPair()
    serveLocal(there, new Addresses({ ports: () => [], urls: () => [] }))
    const session = overHttp2('http://machine', { createConnection: () => here }).on('error', () => {})
    const askAndReset = () =>
      new Promise<number>((resolve, reject) => {
        // Refused at once, so no site is needed.
        const stream = session.request({ ':method': 'CONNECT', ':authority': 'example.com:80' }, { endStream: false })
        stream.on('error', reject).once('response', (headers) => {
          stream.close()
          resolve(Number(headers[':status']))
        })
      })
    try {
      for (let round = 0; round < 30; round++) await Promise.all(Array.from({ length: 50 }, askAndReset))
      expect(await askAndReset()).toBe(403)
    } finally {
      session.destroy()
    }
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

  describe('of several machines', () => {
    /** Two machines with a site on the same port of their own; `heads` — what each was asked with. */
    const heads: Record<string, string[]> = {}
    let sites: Server[]
    let two: LocalProxy
    beforeEach(async () => {
      sites = []
      two = new LocalProxy(async (machine) => {
        heads[machine] = []
        const own = createServer((asked, answer) => {
          heads[machine]!.push(JSON.stringify(asked.headers))
          answer.writeHead(200, { vary: 'accept' }).end(machine)
        })
        own.on('upgrade', (asked: IncomingMessage, socket: Duplex) => {
          heads[machine]!.push(JSON.stringify(asked.headers))
          socket.end(`HTTP/1.1 400 ${machine}\r\n\r\n`)
        })
        // As a site that speaks TLS: the first bytes are no request.
        own.on('clientError', (_error, socket) => socket.write(`raw ${machine}`))
        sites.push(own)
        const port = await listen(own)
        const [here, there] = await socketPair()
        const door = performServerHandshake(there)
        door.on('stream', (stream) => {
          stream.respond({ ':status': 200 })
          join(stream, connect(port, '127.0.0.1'))
        })
        return here
      })
    })
    afterEach(async () => {
      await two.close()
      await Promise.all(sites.map(shut))
    })
    const sent = async (options: { method?: string; path: string; headers?: OutgoingHttpHeaders }) =>
      request({ host: '127.0.0.1', port: await two.port(), ...options, headers: { 'proxy-authorization': `Basic ${Buffer.from(`${two.user}:${two.password}`).toString('base64')}`, ...options.headers } })
    const get = async (headers: OutgoingHttpHeaders = {}) => {
      const asked = await sent({ path: 'http://localhost:5173/', headers })
      return new Promise<{ text: string; vary: string | undefined }>((resolve, reject) => {
        asked.on('error', reject).on('response', (response) => {
          let text = ''
          response.setEncoding('utf8').on('data', (chunk: string) => (text += chunk)).on('end', () => resolve({ text, vary: response.headers.vary }))
        }).end()
      })
    }
    const through = async (bytes: string) => {
      const asked = await sent({ method: 'CONNECT', path: 'localhost:5173' })
      const socket = await new Promise<Duplex>((resolve, reject) => asked.on('error', reject).on('connect', (_response, socket) => resolve(socket)).end())
      let heard = ''
      socket.on('error', () => {}).on('data', (chunk: Buffer) => (heard += chunk.toString()))
      socket.write(bytes)
      await vi.waitFor(() => expect(heard).not.toBe(''))
      return { heard, socket }
    }

    it('leads each request to the machine of its tab, and its header no further', async () => {
      two.asks(new URL('http://localhost:5173/'), 'laptop')
      expect(await get({ [MACHINE_HEADER]: 'desk%20top' })).toMatchObject({ text: 'desk top', vary: expect.stringContaining(MACHINE_HEADER) as string })
      expect((await get({ [MACHINE_HEADER]: 'laptop' })).text).toBe('laptop')
      expect([...heads['desk top']!, ...heads.laptop!].join()).not.toContain(MACHINE_HEADER)
    })

    it('leads one that says no machine, as of a worker, to the last that asked the address', async () => {
      two.asks(new URL('http://localhost:5173/'), 'laptop')
      two.asks(new URL('http://localhost:80/'), 'desktop')
      expect((await get()).text).toBe('laptop')
      expect((await get({ [MACHINE_HEADER]: '%' })).text).toBe('laptop')
    })

    it('leads a WebSocket by its own header, whoever asked the address last', async () => {
      two.asks(new URL('ws://localhost:5173/'), 'laptop')
      const { heard } = await through(`GET /hot HTTP/1.1\r\nHost: localhost:5173\r\nUpgrade: websocket\r\n${MACHINE_HEADER}: desktop\r\nConnection: Upgrade\r\n\r\n`)
      expect(heard).toContain('400 desktop')
      expect(heads.desktop!.join()).toContain('websocket')
      expect(heads.desktop!.join()).not.toContain(MACHINE_HEADER)
    })

    it("ends an encrypted connection of one machine before another's tab gets it", async () => {
      two.asks(new URL('https://localhost:5173/'), 'laptop')
      const { heard, socket } = await through('\x16\x03\x01')
      expect(heard).toBe('raw laptop')
      two.asks(new URL('https://localhost:5173/'), 'laptop')
      expect(socket.destroyed).toBe(false)
      two.asks(new URL('https://localhost:5173/'), 'desktop')
      await vi.waitFor(() => expect(socket.destroyed).toBe(true))
      expect((await through('\x16\x03\x01')).heard).toBe('raw desktop')
    })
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
