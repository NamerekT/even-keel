import { fail, notice, type Notice } from '../notice/notice.js'
import { checkVersion, databaseVersion, type Queryable } from './database.js'
import { connectServer, endQuietly, OLDEST_POSTGRES, serverName, ServerSession, type ServerSettings } from './postgres-client.js'
import type { ServerLink } from './postgres.js'

// What the server's database is before anything is written to it, and its readers outside the service (BTN-2161).

/** The first own table or view of the database; extensions (`pg_stat_statements`) bring theirs, which do not count. */
async function firstTable(db: Queryable): Promise<string | undefined> {
  const { rows } = await db.query<{ name: string }>(
    `select c.relname::text as name from pg_class c
     where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'f')
       and not exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')
     order by c.relname limit 1`,
  )
  return rows[0]?.name
}

/**
 * The schema version of Even Keel's database, 0 — an empty one. Refused: an old server, text not in UTF8, and a database
 * of something else — Tally's has a `schema_version` too, so a table of the chain tells them apart.
 */
export async function serverVersion(db: Queryable, server: string): Promise<number> {
  const { rows } = await db.query<{ number: number; version: string; encoding: string; own: boolean }>(
    `select current_setting('server_version_num')::int as number, current_setting('server_version') as version,
       current_setting('server_encoding') as encoding, to_regclass('public.chain_queue') is not null as own`,
  )
  const { number, version, encoding, own } = rows[0]!
  if (number < OLDEST_POSTGRES * 10_000) throw fail('storage.serverOld', { server, version, needed: String(OLDEST_POSTGRES) })
  if (encoding !== 'UTF8') throw fail('storage.serverEncoding', { server, encoding })
  if (own) return databaseVersion(db)
  const table = await firstTable(db)
  if (table !== undefined) throw fail('storage.serverForeign', { server, table })
  return 0
}

/** Reads the database next to the running service, without its lock; `undefined` — it is empty yet. */
export async function readServerDatabase(settings: ServerSettings): Promise<{ db: Queryable; close(): Promise<void> } | undefined> {
  const server = serverName(settings)
  const client = await connectServer(settings, 'even-keel reader')
  const session = new ServerSession()
  const db: Queryable = { query: (sql, params) => session.query(client, sql, params) }
  try {
    if ((await serverVersion(db, server)) === 0) {
      await endQuietly(client)
      return undefined
    }
    await checkVersion(db, server)
    return { db, close: () => client.end() }
  } catch (error) {
    await endQuietly(client)
    throw error
  }
}

/** What the page says while the connection is lost; `null` — it is there, or the database is in the folder. */
export const lostNotice = (link: ServerLink | undefined): Notice | null =>
  link === undefined || link.lostAt === null ? null : notice('storage.serverLost', { server: link.server })
