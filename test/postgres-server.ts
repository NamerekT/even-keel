import { randomBytes } from 'node:crypto'
import { connect, createServer, type AddressInfo, type Socket } from 'node:net'
import pg from 'pg'
import type { ServerSettings } from '../src/storage/postgres-client.js'

/**
 * The Postgres of the tests (BTN-2161), `postgres://user:password@host:port/postgres` of a user that may create
 * databases. Without it the tests that need a server are skipped and the storage tests run on PGlite alone.
 * `docs/storage/tests.md`.
 */
export const TEST_POSTGRES = process.env.EVEN_KEEL_TEST_POSTGRES || undefined

export function testServerSettings(database: string): ServerSettings {
  const url = new URL(TEST_POSTGRES!)
  return { host: url.hostname, port: Number(url.port || 5432), database, user: decodeURIComponent(url.username), password: decodeURIComponent(url.password) }
}

/** Runs the statements on the server's own database. */
export async function onServer<R extends pg.QueryResultRow>(...statements: string[]): Promise<R[]> {
  const client = new pg.Client({ connectionString: TEST_POSTGRES })
  await client.connect()
  try {
    let rows: R[] = []
    for (const sql of statements) rows = (await client.query<R>(sql)).rows
    return rows
  } finally {
    await client.end()
  }
}

export interface TestDatabase {
  settings: ServerSettings
  drop(): Promise<void>
}

/** The databases of this run, dropped at its end by `test/pglite-template.ts` if a test left them. */
export const testDatabasePrefix = () => `ek_test_${process.env.EVEN_KEEL_TEST_RUN ?? process.pid}_`

/** A database of its own, a copy of `template` when one is named. */
export async function newTestDatabase(template?: string, options = ''): Promise<TestDatabase> {
  const name = `${testDatabasePrefix()}${randomBytes(5).toString('hex')}`
  await onServer(`create database ${name} ${template === undefined ? '' : `template ${template}`} ${options}`)
  return { settings: testServerSettings(name), drop: async () => void (await onServer(`drop database if exists ${name} with (force)`)) }
}

/** A TCP relay before the server: breaks, freezes and refuses connections the way a network does. */
export async function relayTo(target: ServerSettings) {
  const pairs = new Set<[Socket, Socket]>()
  let open = true
  const server = createServer((near) => {
    if (!open) return near.destroy()
    const far = connect({ host: target.host, port: target.port })
    const pair: [Socket, Socket] = [near, far]
    pairs.add(pair)
    near.pipe(far)
    far.pipe(near)
    for (const socket of pair) {
      socket.on('error', () => {})
      socket.on('close', () => {
        if (pairs.delete(pair)) pair.forEach((each) => each.destroy())
      })
    }
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const cut = () => {
    for (const pair of [...pairs]) pair.forEach((each) => each.destroy())
  }
  return {
    settings: { ...target, host: '127.0.0.1', port: (server.address() as AddressInfo).port },
    /** Breaks every connection; `refuse` — and takes no new one until `allow`. */
    cut: (refuse = false) => {
      if (refuse) open = false
      cut()
    },
    allow: () => void (open = true),
    /** The client's end of every connection now open hears nothing more, not even that the server closed it. */
    freeze: () => {
      for (const pair of [...pairs]) {
        const [near, far] = pair
        near.unpipe(far)
        far.unpipe(near)
        near.resume()
        far.resume()
        pairs.delete(pair)
      }
    },
    close: async () => {
      cut()
      await new Promise((resolve) => server.close(resolve))
    },
  }
}

export type Relay = Awaited<ReturnType<typeof relayTo>>

export async function dropTestDatabases(): Promise<void> {
  const names = await onServer<{ datname: string }>(`select datname from pg_database where starts_with(datname, '${testDatabasePrefix()}')`)
  for (const { datname } of names) await onServer(`drop database if exists ${datname} with (force)`)
}
