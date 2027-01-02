import { existsSync } from 'node:fs'
import type { DatabaseSync } from 'node:sqlite'
import { SECRET_TOOL } from '../secret-requests/outcome.js'
import type { TranscriptImage } from '../sessions/entry.js'
import { hasTable, imageV2, inV2, readImage, responsesV2, rowsV2, sessionsV2, stampV2, subagentsV2, toolsV2, turnsV2, type StoredImage } from './db-v2.js'
import type { ToolCall } from './execute-calls.js'
import { databaseFile } from './home.js'
import { answerOf } from './tool-answer.js'
import type { MessageRow, PartRow } from './transcript.js'

/**
 * Reads of an account's `opencode.db` (SQLite in WAL mode, written by every OpenCode process of the account): each read
 * opens the file read-only and closes it at once, so Even Keel never holds it. A tool's output and metadata are left
 * in the file: the feed needs neither, and they make most of a part's size; a shell call's output keeps only its end
 * (`state.outputTail`), for the panel of checks, and a secret request its answer. Only the chat's message the `agent-bridge`
 * package's plugin kept in the metadata before BTN-1323, `evenKeel.mail`, and a count of image attachments are read; a
 * text part, the plugin's posted message with its `metadata` among them, is read whole. Images themselves
 * are read separately by session and call id, without depending on the original file.
 *
 * OpenCode 2 writes other tables of the same file (`db-v2.ts`): each read of a session takes the schema that holds its
 * latest rows (`inV2`), the lists take both, a session or a response of the same id once.
 */
export interface SessionRows {
  messages: MessageRow[]
  parts: PartRow[]
  /** The last change of any row: the transcript is read again only when it moves. */
  stamp: number
}

export interface SessionInfo {
  id: string
  title: string
  directory: string
  createdAt: number
}

const MAIL = `json_extract(data, '$.state.metadata.evenKeel.mail')`
const partData = (stripped: string) => `case when ${MAIL} is null then ${stripped}
  else json_set(${stripped}, '$.state.metadata', json_object('evenKeel', json_object('mail', ${MAIL}))) end`
const OUTPUT = `json_extract(data, '$.state.output')`
const STRIPPED = `json_remove(data, '$.state.output', '$.state.metadata', '$.state.attachments')`
const WITH_OUTPUT = `json_remove(data, '$.state.metadata', '$.state.attachments')`
/**
 * A shell call keeps its output's last 4,000 characters as `state.outputTail` and the exit code its tool put in the
 * metadata as `state.exitCode`: the panel of checks shows them (BTN-1304). A secret request keeps its answer, which
 * never holds the value: the feed's line is read from it (BTN-2404).
 */
const PART_DATA = partData(`case when json_extract(data, '$.tool') = 'bash' and json_type(data, '$.state.output') = 'text'
  then json_set(${STRIPPED}, '$.state.outputTail', substr(${OUTPUT}, -4000), '$.state.exitCode', json_extract(data, '$.state.metadata.exit'))
  when json_extract(data, '$.tool') like '%${SECRET_TOOL}' then ${WITH_OUTPUT}
  else ${STRIPPED} end`)
/** A part with its tool's output, for the logbook's read of results (BTN-1879). */
const PART_WITH_OUTPUT = partData(WITH_OUTPUT)
const IMAGE_TYPE = `json_extract(attachment.value, '$.mime')`
const IMAGE_URL = `json_extract(attachment.value, '$.url')`
const IMAGE_HEADER = `('data:' || ${IMAGE_TYPE} || ';base64,')`
const IMAGE_WHERE = `attachment.type = 'object'
  and json_extract(part.data, '$.type') = 'tool'
  and json_extract(attachment.value, '$.type') = 'file'
  and ${IMAGE_TYPE} like 'image/%'
  and substr(${IMAGE_URL}, 1, length(${IMAGE_HEADER})) = ${IMAGE_HEADER}
  and length(${IMAGE_URL}) > length(${IMAGE_HEADER})`
const IMAGE_COUNT = `(select count(*) from json_each(part.data, '$.state.attachments') as attachment where ${IMAGE_WHERE})`

/** `results` keeps each tool part's output (`state.output`), which the feed leaves out. */
export async function sessionRows(dir: string, sessionId: string, results = false): Promise<SessionRows | undefined> {
  return withDatabase(dir, (db) => {
    if (inV2(db, sessionId)) return rowsV2(db, sessionId, results)
    const found = db.prepare('select 1 from session where id = ?').get(sessionId)
    if (found === undefined) return undefined
    return rowsOf(db, sessionId, results)
  })
}

function rowsOf(db: DatabaseSync, sessionId: string, results: boolean): SessionRows {
  const messages = db
    .prepare('select id, time_created as at, data from message where session_id = ? order by time_created, id')
    .all(sessionId) as unknown as MessageRow[]
  const parts = db
    .prepare(`select id, message_id as message, time_created as at, ${results ? PART_WITH_OUTPUT : PART_DATA} as data, ${IMAGE_COUNT} as images from part where session_id = ? order by id`)
    .all(sessionId) as unknown as PartRow[]
  return { messages, parts, stamp: stampOf(db, sessionId) }
}

/** A subagent's session of a session: its title, the parent's call that started it when its part names it, and its rows. */
export interface SubagentRows {
  id: string
  title: string
  call?: string
  rows: SessionRows
}

/**
 * The subagents' sessions a session started (`parent_id`), oldest first (BTN-1879). The parent's `task` part names its
 * child in `state.metadata.sessionId`; a part that does not leaves the child without its call.
 */
export async function subagentRows(dir: string, sessionId: string, results = false): Promise<SubagentRows[]> {
  return (
    (await withDatabase(dir, (db) => {
      if (inV2(db, sessionId)) return subagentsV2(db, sessionId, results)
      const children = db
        .prepare('select id, title from session where parent_id = ? order by time_created, id')
        .all(sessionId) as unknown as { id: string; title: string }[]
      const calls = db
        .prepare(`select json_extract(data, '$.state.metadata.sessionId') as child, json_extract(data, '$.callID') as call from part where session_id = ? and json_extract(data, '$.type') = 'tool' and json_extract(data, '$.state.metadata.sessionId') is not null`)
        .all(sessionId) as unknown as { child: unknown; call: unknown }[]
      const callOf = new Map(calls.flatMap(({ child, call }) => (typeof child === 'string' && typeof call === 'string' ? [[child, call] as const] : [])))
      return children.map((child): SubagentRows => {
        const call = callOf.get(child.id)
        return { id: child.id, title: child.title, ...(call === undefined ? {} : { call }), rows: rowsOf(db, child.id, results) }
      })
    })) ?? []
  )
}

/** Picture `index` of a tool result, kept in OpenCode's database after its source file is gone. */
export async function sessionImage(dir: string, sessionId: string, tool: string, index: number): Promise<TranscriptImage | undefined> {
  if (!Number.isInteger(index) || index < 0) return undefined
  const image = await withDatabase(dir, (db): StoredImage | undefined => inV2(db, sessionId) ? imageV2(db, dir, sessionId, tool, index) : db.prepare(
    `select ${IMAGE_TYPE} as type, substr(${IMAGE_URL}, length(${IMAGE_HEADER}) + 1) as data
       from part, json_each(part.data, '$.state.attachments') as attachment
      where part.session_id = ? and json_extract(part.data, '$.callID') = ? and ${IMAGE_WHERE}
      order by part.id, attachment.key limit 1 offset ?`,
  ).get(sessionId, tool, index) as TranscriptImage | undefined)
  return readImage(image)
}

/** When the session's rows last changed; `undefined` — the folder has no such session. */
export async function sessionStamp(dir: string, sessionId: string): Promise<number | undefined> {
  return withDatabase(dir, (db) => {
    if (inV2(db, sessionId)) return stampV2(db, sessionId)
    return db.prepare('select 1 from session where id = ?').get(sessionId) === undefined ? undefined : stampOf(db, sessionId)
  })
}

/** The account's sessions, newest first; subagents' sessions (`parent_id`) are left out. */
export async function sessionList(dir: string): Promise<SessionInfo[]> {
  return (await withDatabase(dir, sessionsOf)) ?? []
}

function sessionsOf(db: DatabaseSync): SessionInfo[] {
  const old = () => db.prepare('select id, title, directory, time_created as createdAt from session where parent_id is null').all() as unknown as SessionInfo[]
  return bothSchemas(db, () => sessionsV2(db), old).sort((a, b) => b.createdAt - a.createdAt)
}

/** The rows of both schemas, those of one id once: the new row wins. */
function bothSchemas<T extends { id: string }>(db: DatabaseSync, fresh: () => T[], old: () => T[]): T[] {
  if (!hasTable(db, 'session_v2')) return old()
  const found = fresh()
  if (!hasTable(db, 'session')) return found
  const known = new Set(found.map(({ id }) => id))
  return [...found, ...old().filter(({ id }) => !known.has(id))]
}

/** A response of the model with its session, as Tally counts it: the message's own JSON holds the tokens and the model. */
export interface ResponseRow {
  id: string
  session: string
  /** The session that started this one as a subagent; `null` for a session of its own. */
  parent: string | null
  title: string
  at: number
  data: string
}

/**
 * Every response in the account's `opencode.db` file; `undefined` when it cannot be read. A move to OpenCode 2 keeps the
 * message ids, so a moved response counts once; one it dropped (a compaction's summary step) or 1.x added later stays.
 */
export async function responseRows(file: string): Promise<ResponseRow[] | undefined> {
  return withFile(file, (db) => {
    const old = () =>
      db
        .prepare(
          `select m.id, m.session_id as session, s.parent_id as parent, s.title, m.time_created as at, m.data
             from message m join session s on s.id = m.session_id
            where json_extract(m.data, '$.role') = 'assistant'`,
        )
        .all() as unknown as ResponseRow[]
    return bothSchemas(db, () => responsesV2(db), old)
  })
}

/** A tool call of a session or of its subagent, as Tally counts it. */
export interface ToolRow {
  session: string
  parent: string | null
  /** The response that asked for it. */
  message: string
  at: number
  cwd: string | null
  /** In the shape of 1.x; of its answer `state` holds only what `answerOf` keeps, so no output is loaded whole. */
  call: ToolCall
  /** The folder of a loaded skill, which names its plugin. */
  skillDir: string | null
}

/** Every tool call in the account's `opencode.db`, those of one id once; `undefined` when it cannot be read. */
export async function toolRows(file: string): Promise<ToolRow[] | undefined> {
  return withFile(file, (db) => {
    const rows = [...(hasTable(db, 'session') ? toolsV1(db) : []), ...(hasTable(db, 'session_v2') ? toolsV2(db) : [])]
    return [...new Map(rows.map((row) => [`${row.session} ${String(row.call.callID)}`, row])).values()]
  })
}

function toolsV1(db: DatabaseSync): ToolRow[] {
  const exit = `json_extract(p.data, '$.state.metadata.exit')`
  const output = `json_extract(p.data, '$.state.output')`
  const stored = db
    .prepare(
      `select p.message_id as message, p.session_id as session, s.parent_id as parent, p.time_created as at,
              json_extract(m.data, '$.path.cwd') as cwd,
              json_remove(p.data, '$.state.output', '$.state.metadata', '$.state.attachments') as data,
              length(${output}) as chars, ${exit} as exit,
              case when ${exit} <> 0 then substr(${output}, 1, 500) end as head,
              json_extract(p.data, '$.state.metadata.dir') as skillDir
         from part p join message m on m.id = p.message_id join session s on s.id = p.session_id
        where json_extract(p.data, '$.type') = 'tool' order by p.time_created, p.id`,
    )
    .all() as unknown as (Omit<ToolRow, 'call'> & { data: string; chars: number | null; exit: number | null; head: string | null })[]
  return stored.map(({ data, chars, exit, head, ...row }) => {
    const call = JSON.parse(data) as ToolCall
    return { ...row, call: { ...call, state: { ...call.state, ...answerOf(chars, exit, head) } } }
  })
}

/** A message of a session or of its subagent (`sub` 1), as Tally splits the session into turns. */
export interface TurnRow {
  id: string
  sub: number
  at: number
  /** The message's JSON without its summary, system prompt, tools and path. */
  data: string
  /** A user message's own text parts; `null` for a response or a message with none, such as a compaction's. */
  text: string | null
}

/** The ids of the file's sessions, subagents' left out; `undefined` when it cannot be read. */
export async function topSessions(file: string): Promise<string[] | undefined> {
  return withFile(file, (db) => {
    const ids = (table: string) => db.prepare(`select id from ${table} where parent_id is null`).all() as unknown as { id: string }[]
    return bothSchemas(db, () => ids('session_v2'), () => ids('session')).map(({ id }) => id)
  })
}

/** The messages of a session and of its subagents in time order; `undefined` when the file cannot be read. */
export async function turnRows(file: string, sessionId: string): Promise<TurnRow[] | undefined> {
  return withFile(
    file,
    (db) =>
      inV2(db, sessionId) ? turnsV2(db, sessionId) : db
        .prepare(
          `select m.id, (m.session_id <> ?) as sub, m.time_created as at,
                  json_remove(m.data, '$.summary', '$.system', '$.tools', '$.path') as data,
                  case when json_extract(m.data, '$.role') = 'user' then (
                    select group_concat(text, char(10)) from (
                      select json_extract(p.data, '$.text') as text from part p
                       where p.message_id = m.id and json_extract(p.data, '$.type') = 'text' order by p.id)) end as text
             from message m
            where m.session_id = ? or m.session_id in (select id from session where parent_id = ?)
            order by m.time_created, m.id`,
        )
        .all(sessionId, sessionId, sessionId) as unknown as TurnRow[],
  )
}

function stampOf(db: DatabaseSync, sessionId: string): number {
  const row = db
    .prepare(
      `select max(stamp) as stamp from (
         select max(time_updated) as stamp from message where session_id = ?
         union all select max(time_updated) from part where session_id = ?
         union all select time_updated from session where id = ?)`,
    )
    .get(sessionId, sessionId, sessionId) as { stamp: number | null } | undefined
  return row?.stamp ?? 0
}

/** One read of the account's database; `undefined` when there is none or it could not be read. */
export function withDatabase<T>(dir: string, read: (db: DatabaseSync) => T): Promise<T | undefined> {
  return withFile(databaseFile(dir), read)
}

async function withFile<T>(file: string, read: (db: DatabaseSync) => T): Promise<T | undefined> {
  if (!existsSync(file)) return undefined
  const { DatabaseSync } = await import('node:sqlite')
  let db: DatabaseSync | undefined
  try {
    db = new DatabaseSync(file, { readOnly: true })
    return read(db)
  } catch {
    return undefined
  } finally {
    db?.close()
  }
}
