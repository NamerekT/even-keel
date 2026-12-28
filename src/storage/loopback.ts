import { randomBytes, timingSafeEqual } from 'node:crypto'
import type { Socket } from 'node:net'
import type { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'

// Every user of the computer can open a loopback port and PGlite asks for no password, so the owner of a database
// folder asks for one itself before a connection reaches PGlite (BTN-2692). Each open makes a new one and keeps it in
// owner.json, which only the owner's user reads (on Windows: whoever may read the folder, the database included).

// A stranger who says nothing holds one of the server's connections no longer than this. Generous: the owner's event
// loop can stand still for seconds under a heavy query.
const AUTH_TIMEOUT_MS = 30_000
// Postgres takes no longer startup packet either.
const MAX_MESSAGE = 10_000
const PROTOCOL_MAJOR = 3
const SSL_REQUEST = 80877103
const GSS_REQUEST = 80877104

const int32 = (value: number) => {
  const bytes = Buffer.alloc(4)
  bytes.writeInt32BE(value)
  return bytes
}
const backend = (type: string, body: Buffer) => Buffer.concat([Buffer.from(type), int32(body.length + 4), body])
const PASSWORD_REQUEST = backend('R', int32(3))
const REFUSAL = backend('E', Buffer.from('SFATAL\0VFATAL\0C28P01\0Mpassword authentication failed\0\0'))

export interface Served {
  port: number
  password: string
  stop(): Promise<void>
}

/** Serves the database to clients of the Postgres protocol that give the password, on a free loopback port. */
export async function serveOnLoopback(db: PGlite, maxConnections: number): Promise<Served> {
  const password = randomBytes(24).toString('base64url')
  const server = new PGLiteSocketServer({ db, host: '127.0.0.1', port: 0, maxConnections })
  const waiting = new Set<Socket>()
  // The library has no hook for authentication; every connection passes through this private method of its.
  const library = server as unknown as { handleConnection?: (socket: Socket) => Promise<void> }
  const handle = library.handleConnection
  if (typeof handle !== 'function') throw new Error('storage: the socket server of PGlite changed, its port cannot be closed to other users')
  library.handleConnection = async (socket) => {
    waiting.add(socket)
    socket.once('close', () => waiting.delete(socket))
    const startup = await authenticated(socket, password)
    if (startup === null) return
    waiting.delete(socket)
    // PGlite answers the startup message itself, "authentication ok" included: it gets it as if it had just arrived.
    socket.unshift(startup)
    await handle.call(server, socket)
    socket.resume()
  }
  await server.start()
  return {
    port: Number(server.getServerConn().split(':').at(-1)),
    password,
    stop: async () => {
      // The server does not know these yet, and its close would wait for them.
      for (const socket of waiting) socket.destroy()
      await server.stop()
    },
  }
}

/** The client's startup message once it has given the password, the socket paused; `null` — the connection is dropped. */
function authenticated(socket: Socket, password: string): Promise<Buffer | null> {
  const expected = Buffer.from(`${password}\0`)
  return new Promise((done) => {
    let buffer = Buffer.alloc(0)
    let startup: Buffer | undefined
    const finish = (result: Buffer | null) => {
      clearTimeout(timer)
      socket.off('data', read)
      socket.off('close', closed)
      done(result)
    }
    const closed = () => finish(null)
    const refuse = (answer?: Buffer) => {
      finish(null)
      if (answer === undefined) socket.destroy()
      else socket.end(answer, () => socket.destroy())
    }
    const read = (data: Buffer) => {
      buffer = Buffer.concat([buffer, data])
      while (startup === undefined) {
        if (buffer.length < 8) return
        const length = buffer.readInt32BE(0)
        if (length < 8 || length > MAX_MESSAGE) return refuse()
        if (buffer.length < length) return
        const code = buffer.readInt32BE(4)
        const message = buffer.subarray(0, length)
        buffer = buffer.subarray(length)
        if (code === SSL_REQUEST || code === GSS_REQUEST) socket.write('N')
        else if (code >>> 16 === PROTOCOL_MAJOR) {
          startup = message
          socket.write(PASSWORD_REQUEST)
        } else return refuse() // A cancel request: there is nothing to cancel.
      }
      if (buffer.length < 5) return
      const length = buffer.readInt32BE(1)
      if (buffer[0] !== 'p'.charCodeAt(0) || length < 4 || length > MAX_MESSAGE) return refuse()
      if (buffer.length < length + 1) return
      const given = buffer.subarray(5, length + 1)
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) return refuse(REFUSAL)
      socket.pause()
      finish(Buffer.concat([startup, buffer.subarray(length + 1)]))
    }
    const timer = setTimeout(() => refuse(), AUTH_TIMEOUT_MS)
    timer.unref()
    socket.on('error', () => {})
    socket.once('close', closed)
    socket.on('data', read)
  })
}
