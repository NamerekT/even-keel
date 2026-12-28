import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { connect, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openLocalTally, type LocalTally } from '../../tally/src/local.js'
import { databaseDirOf, openStateDatabase, readOwner, type StateDatabase } from './owner.js'

// Every user of the computer can open a loopback port: only one who can read owner.json gets in (BTN-2692).

const attempt = async (port: number, password: string) => {
  const client = new pg.Client({ host: '127.0.0.1', port, database: 'postgres', user: 'postgres', password })
  try {
    await client.connect()
    return (await client.query('select 1 as one')).rows
  } finally {
    await client.end().catch(() => {})
  }
}

const int32 = (value: number) => {
  const bytes = Buffer.alloc(4)
  bytes.writeInt32BE(value)
  return bytes
}
const startup = () => {
  const body = Buffer.concat([int32(196608), Buffer.from('user\0postgres\0database\0postgres\0\0')])
  return Buffer.concat([int32(body.length + 4), body])
}
const query = (sql: string) => Buffer.concat([Buffer.from('Q'), int32(sql.length + 5), Buffer.from(`${sql}\0`)])

const opened = (port: number) =>
  new Promise<Socket>((resolve, reject) => {
    const socket = connect(port, '127.0.0.1', () => resolve(socket))
    socket.once('error', reject)
  })

/** All that the port answers until it closes the connection. */
const answered = (socket: Socket) =>
  new Promise<string>((resolve) => {
    const chunks: Buffer[] = []
    socket.on('data', (data) => chunks.push(data))
    socket.on('error', () => {})
    socket.once('close', () => resolve(Buffer.concat(chunks).toString('latin1')))
  })

describe('the port a database folder is served on', { timeout: 120_000 }, () => {
  let dir: string
  let state: StateDatabase
  let tally: LocalTally
  let port: number
  let password: string

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'even-keel-port-'))
    state = await openStateDatabase(databaseDirOf(dir))
    tally = await openLocalTally(join(dir, 'tally'), () => {})
    const owner = (await readOwner(databaseDirOf(dir)))!
    port = owner.port
    password = owner.password!
  }, 120_000)
  afterAll(async () => {
    await state?.close()
    await tally?.close()
    rmSync(dir, { recursive: true, force: true })
  })

  it('refuses a client with no password or a made-up one', async () => {
    await expect(attempt(port, '')).rejects.toThrow(/password authentication failed/)
    await expect(attempt(port, 'guess')).rejects.toThrow(/password authentication failed/)
    await expect(attempt(tally.settings.port, '')).rejects.toThrow(/password authentication failed/)
    await expect(attempt(tally.settings.port, password)).rejects.toThrow(/password authentication failed/)
  })

  it('lets in one with the password of its owner', async () => {
    expect(await attempt(port, password)).toEqual([{ one: 1 }])
    expect(await attempt(tally.settings.port, tally.settings.password!)).toEqual([{ one: 1 }])
  })

  it.skipIf(process.platform === 'win32')('keeps the password where only the owner reads it', () => {
    for (const folder of [databaseDirOf(dir), join(dir, 'tally')]) {
      expect(statSync(join(folder, 'owner.json')).mode & 0o077).toBe(0)
      expect(statSync(folder).mode & 0o077).toBe(0)
    }
  })

  it('runs nothing for a client that sends a query instead of the password', async () => {
    const socket = await opened(port)
    const answer = answered(socket)
    socket.write(Buffer.concat([startup(), query(`select 'leaked'`)]))
    expect(await answer).not.toContain('leaked')
  })

  it('answers a request for encryption with a no, and then asks for the password', async () => {
    const socket = await opened(port)
    const first = new Promise<string>((resolve) => socket.once('data', (data) => resolve(data.toString('latin1'))))
    socket.write(Buffer.concat([int32(8), int32(80877103)]))
    expect(await first).toBe('N')
    const second = new Promise<Buffer>((resolve) => socket.once('data', resolve))
    socket.write(startup())
    expect(await second).toEqual(Buffer.concat([Buffer.from('R'), int32(8), int32(3)]))
    socket.destroy()
  })

  it('does not wait for a connection that has sent no password when it closes', async () => {
    const other = await openLocalTally(join(dir, 'closing'), () => {})
    const socket = await opened(other.settings.port)
    const closed = answered(socket)
    socket.write(startup())
    await new Promise((resolve) => socket.once('data', resolve))
    await other.close()
    await closed
  })
})
