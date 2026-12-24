import { mkdirSync, mkdtempSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { databaseFile } from './home.js'

/** The tables of OpenCode 1.x Even Keel reads, with its columns only. */
const V1 = `
  create table session (id text primary key, parent_id text, title text, directory text, time_created integer, time_updated integer);
  create table message (id text primary key, session_id text, time_created integer, time_updated integer, data text);
  create table part (id text primary key, message_id text, session_id text, time_created integer, time_updated integer, data text);`

/** The same of OpenCode 2, cut from the schema 2.6.7 made on the bench (BTN-2318). */
const V2 = `
  create table session_v2 (id text primary key, parent_id text, title text, directory text not null, time_created integer not null, time_updated integer not null);
  create table session_message (id text primary key, session_id text not null, type text not null, seq integer not null, time_created integer not null, time_updated integer not null, data text not null);
  create table session_part (message_id text not null, session_id text not null, ordinal integer not null, type text not null, call_id text, time_created integer not null, time_updated integer not null, data text not null, primary key (message_id, ordinal));
  create table blob (hash text primary key, data blob not null);
  create table kv (key text primary key, value text not null, time_created integer not null, time_updated integer not null);`

/** The sign-ins' tables; a database of 1.x has them too, with no credential and no row of OpenCode 2's import. */
const CREDENTIALS = `
  create table credential (id text primary key, integration_id text, label text not null, value text not null, connector_id text, method_id text, active integer, time_created integer not null, time_updated integer not null);
  create table migration (id text primary key, time_completed integer not null);`

type Json = Record<string, unknown>

/** An account folder with an `opencode.db` of either schema or, after a move from 1.x, of both. */
export class SampleDatabase {
  readonly dir = mkdtempSync(join(tmpdir(), 'ek-opencode-v2-'))
  readonly file = databaseFile(this.dir)
  private seq = 0

  constructor(...schemas: ('v1' | 'v2' | 'credentials')[]) {
    mkdirSync(join(this.dir, 'data', 'opencode'), { recursive: true })
    this.write((db) => {
      if (schemas.includes('v1')) db.exec(V1)
      if (schemas.includes('v2')) db.exec(V2)
      if (schemas.includes('credentials')) db.exec(CREDENTIALS)
    })
  }

  /** The models.dev catalogue as OpenCode 2 packs it, with the small row of its state beside it. */
  catalogue(providers: Json[], at: number, key = 'models-dev:v10:catalog'): void {
    const base = gzipSync(JSON.stringify(providers)).toString('base64')
    this.write((db) => {
      const put = db.prepare('insert or replace into kv values (?, ?, ?, ?)')
      put.run(key, JSON.stringify({ updatedAt: at, digest: 'd', version: '2.6.7', base, dateCosts: [] }), at, at)
      put.run(`${key}:meta`, JSON.stringify({ updatedAt: at + 1, version: '2.6.7' }), at, at + 1)
    })
  }

  /** OpenCode 2 ran in the folder for the first time: it has taken `auth.json` in. */
  move(at: number): void {
    this.write((db) => db.prepare('insert into migration values (?, ?)').run('20260805200742_import_legacy_credentials', at))
  }

  /** `active: null` — as the import from `auth.json` leaves it. */
  credential(id: string, provider: string, value: Json, at: number, active: boolean | null = true): void {
    this.write((db) =>
      db.prepare('insert into credential (id, integration_id, label, value, active, time_created, time_updated) values (?, ?, ?, ?, ?, ?, ?)')
        .run(id, provider, 'default', JSON.stringify(value), active === null ? null : Number(active), at, at),
    )
  }

  session1(id: string, at: number, parent: string | null = null, title = 'DEMO-1'): void {
    this.write((db) => db.prepare('insert into session values (?, ?, ?, ?, ?, ?)').run(id, parent, title, '/work/demo', at, at))
  }

  message1(id: string, session: string, at: number, data: Json, parts: Json[] = []): void {
    this.write((db) => {
      db.prepare('insert into message values (?, ?, ?, ?, ?)').run(id, session, at, at, JSON.stringify(data))
      parts.forEach((part, index) => db.prepare('insert into part values (?, ?, ?, ?, ?, ?)').run(`prt_${id}_${index}`, id, session, at, at, JSON.stringify(part)))
    })
  }

  session2(id: string, at: number, parent: string | null = null, title: string | null = 'DEMO-1'): void {
    this.write((db) => db.prepare('insert into session_v2 values (?, ?, ?, ?, ?, ?)').run(id, parent, title, '/work/demo', at, at))
  }

  /** `parts` go into `session_part`, as a step of OpenCode 2 keeps them; a step moved from 1.x has them in `data.content`. */
  message2(id: string, session: string, type: string, at: number, data: Json, parts: Json[] = []): void {
    this.write((db) => {
      const whole = { time: { created: at }, ...(type === 'assistant' ? { content: [] } : {}), ...data }
      db.prepare('insert into session_message values (?, ?, ?, ?, ?, ?, ?)').run(id, session, type, this.seq++, at, at, JSON.stringify(whole))
      parts.forEach((part, ordinal) =>
        db.prepare('insert into session_part values (?, ?, ?, ?, ?, ?, ?, ?)').run(id, session, ordinal, String(part.type), typeof part.id === 'string' ? part.id : null, at, at, JSON.stringify(part)),
      )
    })
  }

  write(change: (db: DatabaseSync) => void): void {
    const db = new DatabaseSync(this.file)
    try {
      change(db)
    } finally {
      db.close()
    }
  }
}
