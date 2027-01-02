import { readFile } from 'node:fs/promises'
import type { DatabaseSync } from 'node:sqlite'
import { SECRET_TOOL } from '../secret-requests/outcome.js'
import type { TranscriptImage } from '../sessions/entry.js'
import type { ResponseRow, SessionInfo, SessionRows, SubagentRows, ToolRow, TurnRow } from './db.js'
import { errorV1 } from './errors-v2.js'
import { blobFile } from './home.js'
import { nestedCalls, type ToolCall } from './execute-calls.js'
import { answerOf } from './tool-answer.js'
import type { MessageRow, PartRow } from './transcript.js'

/**
 * OpenCode 2's tables of the same `opencode.db` (BTN-2325, its schema of 2.6.7): `session_v2`, `session_message` (ordered
 * by `seq`) and `session_part`. The rows are given in the shape of 1.x, so the fold and Tally know one shape only.
 *
 * The first run of version 2 copies every session of 1.x here under the same session and message ids and leaves the old
 * rows; from then on each version writes its own tables. A step moved from 1.x holds its parts in `data.content`, a
 * new one keeps that empty and its parts in `session_part`.
 */
type Json = Record<string, unknown>

const HAS_TABLE = `select 1 from sqlite_master where type = 'table' and name = ?`

export function hasTable(db: DatabaseSync, name: string): boolean {
  return db.prepare(HAS_TABLE).get(name) !== undefined
}

/**
 * Whether the session is read from the new tables: it is there, and 1.x has not gone on with its own copy since the
 * move (a session that was running on 1.x finishes on it).
 */
export function inV2(db: DatabaseSync, sessionId: string): boolean {
  if (!hasTable(db, 'session_v2') || db.prepare('select 1 from session_v2 where id = ?').get(sessionId) === undefined) return false
  if (!hasTable(db, 'session')) return true
  const newest = (first: string, second: string) =>
    (db
      .prepare(`select max(coalesce((select max(time_updated) from ${first} where session_id = ?), 0), coalesce((select max(time_updated) from ${second} where session_id = ?), 0)) as at`)
      .get(sessionId, sessionId) as { at: number }).at
  return newest('session_message', 'session_part') >= newest('message', 'part')
}

/** The types that made a request to the model; the compaction's own tokens are billed as a step's. */
const RESPONSES = `('assistant', 'compaction')`
const ENVELOPE = `json_remove(m.data, '$.content', '$.files', '$.snapshot', '$.summary', '$.native')`
/** The folder at the message: the last move before it, else where the first move after it came from, else the session's. */
const CWD = `coalesce(
  (select json_extract(l.data, '$.location.directory') from session_message l
    where l.session_id = m.session_id and l.type = 'location-switched' and l.seq < m.seq order by l.seq desc limit 1),
  (select json_extract(l.data, '$.previous.location.directory') from session_message l
    where l.session_id = m.session_id and l.type = 'location-switched' and l.seq > m.seq order by l.seq limit 1),
  s.directory)`

const PARTS = `with parts as (
  select message_id as message, ordinal, time_created as at, data from session_part where session_id = :session
  union all
  select m.id, c.key, coalesce(json_extract(c.value, '$.time.created'), m.time_created), c.value
    from session_message m, json_each(m.data, '$.content') c
   where m.session_id = :session and m.type = 'assistant' and c.type = 'object')`
const TEXTS = `(select group_concat(json_extract(c.value, '$.text'), char(10)) from json_each(p.data, '$.state.content') c
  where c.type = 'object' and json_extract(c.value, '$.type') = 'text')`
const URI = `json_extract(c.value, '$.uri')`
const MIME = `json_extract(c.value, '$.mime')`
const IMAGE_HEADER = `('data:' || ${MIME} || ';base64,')`
/** A picture is kept as a data URL or, once OpenCode moved its bytes out, as `media:<hash>`. */
const IMAGE_WHERE = `c.type = 'object' and json_extract(c.value, '$.type') = 'file' and ${MIME} like 'image/%'
  and (${URI} like 'media:_%' or (substr(${URI}, 1, length(${IMAGE_HEADER})) = ${IMAGE_HEADER} and length(${URI}) > length(${IMAGE_HEADER})))`

export function rowsV2(db: DatabaseSync, sessionId: string, results: boolean): SessionRows {
  const stored = db
    .prepare(
      `select m.id, m.type, m.seq, m.time_created as at, ${ENVELOPE} as data, ${CWD} as cwd
         from session_message m join session_v2 s on s.id = m.session_id
        where m.session_id = ? and m.type in ('user', 'assistant', 'compaction') order by m.seq`,
    )
    .all(sessionId) as unknown as { id: string; type: string; seq: number; at: number; data: string; cwd: string }[]
  const messages = stored.map(({ id, type, seq, at, data, cwd }): MessageRow => ({ id, seq, at, data: messageData(type, data, cwd, at) }))
  const prompts = stored.flatMap(({ id, type, at, data }): PartRow[] => (type === 'user' ? [promptPart(id, at, data)] : []))
  const shell = `json_extract(p.data, '$.name') in ('bash', 'shell')`
  const program = `json_extract(p.data, '$.name') = 'execute'`
  // The feed's line of a secret request is read from its answer (BTN-2404); a step moved from 1.x has the call itself.
  const secret = `(json_extract(p.data, '$.name') like '%${SECRET_TOOL}' or ${program} and json_extract(p.data, '$.state.metadata.toolCalls') like '%${SECRET_TOOL}"%')`
  const parts = db
    .prepare(
      `${PARTS} select p.message, p.ordinal, p.at, json_remove(p.data, '$.native', '$.state.content', '$.state.metadata') as data,
              case when ${results ? '1' : secret} then ${TEXTS} end as output,
              case when ${results ? '0' : shell} then substr(${TEXTS}, -4000) end as tail,
              case when ${shell} then json_extract(p.data, '$.state.metadata.exit') end as exit,
              case when ${program} then json_extract(p.data, '$.state.metadata.toolCalls') end as calls,
              case when ${program} and json_extract(p.data, '$.state.metadata.error') then substr(${TEXTS}, 1, 4000) end as failure,
              json_extract(p.data, '$.state.metadata.evenKeel.mail') as mail,
              (select count(*) from json_each(p.data, '$.state.content') c where ${IMAGE_WHERE}) as images
         from parts p order by p.message, p.ordinal`,
    )
    .all({ session: sessionId }) as unknown as StoredPart[]
  return { messages, parts: [...prompts, ...parts.flatMap(partRows)], stamp: stampV2(db, sessionId) }
}

interface StoredPart {
  message: string
  ordinal: number
  at: number
  data: string
  output: string | null
  /** The end of a shell call's output, when the whole of it is not asked for. */
  tail: string | null
  exit: number | null
  /** The calls the program of `execute` made, as JSON. */
  calls: string | null
  /** Why that program failed: its state is `completed` all the same. */
  failure: string | null
  mail: string | null
  images: number
}

/**
 * A part as 1.x writes it: the tool's name and call under its keys, the output as text, the times inside the state; the
 * program of `execute` — as the calls it made (`nestedCalls`).
 */
function partRows({ message, ordinal, at, data, output, tail, exit, calls, failure, mail, images }: StoredPart): PartRow[] {
  const row = { id: `${message}:${String(ordinal).padStart(6, '0')}`, message, at, images }
  const part = json(data)
  if (part.type !== 'tool') return [{ ...row, data }]
  const answer = {
    ...(output === null ? {} : { output }),
    ...(tail === null ? {} : { outputTail: tail }),
    ...(exit === null ? {} : { exitCode: exit }),
    ...(mail === null ? {} : { metadata: { evenKeel: { mail } } }),
  }
  // The pictures belong to the part's own id, which one call of the program keeps.
  return nestedCalls(callOf(part, failure, answer), calls).map((each, index) => ({
    ...row,
    id: `${row.id}:${String(index).padStart(3, '0')}`,
    images: each.callID === part.id ? images : 0,
    data: JSON.stringify(each),
  }))
}

/** A tool part under 1.x's keys, `answer` in its state. */
function callOf(part: Json, failure: string | null, answer: Json): ToolCall {
  const state = object(part.state)
  const time = object(part.time)
  const refusal = failure ?? object(state.error).message
  return {
    type: 'tool',
    tool: part.name,
    callID: part.id,
    state: {
      // A call the model is still writing has its input as unfinished text.
      status: state.status === 'streaming' ? 'pending' : failure === null ? state.status : 'error',
      input: typeof state.input === 'object' ? state.input : {},
      ...(typeof refusal === 'string' ? { error: refusal } : {}),
      ...answer,
      time: { start: time.ran ?? time.created, end: time.completed },
    },
  }
}

/** Every tool call of every session of the new tables, for Tally (`ToolRow`). */
export function toolsV2(db: DatabaseSync): ToolRow[] {
  const shell = `json_extract(p.data, '$.name') in ('bash', 'shell')`
  const program = `json_extract(p.data, '$.name') = 'execute'`
  const exit = `json_extract(p.data, '$.state.metadata.exit')`
  const stored = db
    .prepare(
      `with parts as (
         select message_id as message, ordinal, data from session_part
         union all
         select m.id, c.key, c.value from session_message m, json_each(m.data, '$.content') c where m.type = 'assistant' and c.type = 'object')
       select p.message, m.session_id as session, s.parent_id as parent, m.time_created as at, ${CWD} as cwd,
              json_remove(p.data, '$.native', '$.state.content', '$.state.metadata') as data,
              length(${TEXTS}) as chars,
              case when ${shell} then ${exit} end as exit,
              case when ${shell} and ${exit} <> 0 then substr(${TEXTS}, 1, 500) end as head,
              case when ${program} then json_extract(p.data, '$.state.metadata.toolCalls') end as calls,
              case when ${program} and json_extract(p.data, '$.state.metadata.error') then substr(${TEXTS}, 1, 500) end as failure,
              json_extract(p.data, '$.state.metadata.dir') as skillDir
         from parts p join session_message m on m.id = p.message join session_v2 s on s.id = m.session_id
        where json_extract(p.data, '$.type') = 'tool' order by m.time_created, m.id, p.ordinal`,
    )
    .all() as unknown as (Omit<ToolRow, 'call'> & { data: string; chars: number | null; exit: number | null; head: string | null; calls: string | null; failure: string | null })[]
  return stored.flatMap(({ data, chars, exit, head, calls, failure, ...row }) =>
    nestedCalls(callOf(json(data), failure, answerOf(chars, exit, head)), calls).map((call) => ({ ...row, call })),
  )
}

/** A prompt has no parts of its own: its text and the label of a posted line are on the message. */
function promptPart(id: string, at: number, data: string): PartRow {
  const { text, metadata } = json(data)
  return { id: `${id}:prompt`, message: id, at, data: JSON.stringify({ type: 'text', text, metadata }) }
}

/** The end of a refused step is when its error was written, which a wait counts from. */
function messageData(type: string, data: string, cwd: string | null, at: number): string {
  const { model, tokens, time, finish, error } = json(data)
  if (type === 'user') return JSON.stringify({ role: 'user', time })
  const { providerID, id } = object(model)
  const { completed } = object(time)
  const failedAt = typeof completed === 'number' ? completed : at
  return JSON.stringify({ role: 'assistant', providerID, modelID: id, path: { cwd }, tokens, time, finish, ...(error === undefined ? {} : { error: errorV1(object(error), failedAt) }) })
}

export function stampV2(db: DatabaseSync, sessionId: string): number {
  const row = db
    .prepare(
      `select max(stamp) as stamp from (
         select max(time_updated) as stamp from session_message where session_id = :session
         union all select max(time_updated) from session_part where session_id = :session
         union all select time_updated from session_v2 where id = :session)`,
    )
    .get({ session: sessionId }) as { stamp: number | null } | undefined
  return row?.stamp ?? 0
}

/** A follow-up names the same child again, so its call is the first one that did. */
export function subagentsV2(db: DatabaseSync, sessionId: string, results: boolean): SubagentRows[] {
  const calls = db
    .prepare(
      `${PARTS} select coalesce(json_extract(p.data, '$.state.metadata.sessionID'), json_extract(p.data, '$.state.metadata.sessionId')) as child,
              json_extract(p.data, '$.id') as call
         from parts p join session_message m on m.id = p.message
        where json_extract(p.data, '$.type') = 'tool' and json_extract(p.data, '$.name') in ('subagent', 'task') order by m.seq, p.ordinal`,
    )
    .all({ session: sessionId }) as unknown as { child: string | null; call: string }[]
  const children = db
    .prepare(`select id, coalesce(title, '') as title from session_v2 where parent_id = ? order by time_created, id`)
    .all(sessionId) as unknown as { id: string; title: string }[]
  return children.map((child): SubagentRows => {
    const call = calls.find((each) => each.child === child.id)?.call
    return { ...child, ...(call === undefined ? {} : { call }), rows: rowsV2(db, child.id, results) }
  })
}

/** Where a picture is: its bytes in base64, or the file OpenCode keeps them in. */
export type StoredImage = TranscriptImage | { type: string; file: string }

export function imageV2(db: DatabaseSync, dir: string, sessionId: string, tool: string, index: number): StoredImage | undefined {
  const found = db
    .prepare(
      `${PARTS} select ${MIME} as type, ${URI} as uri from parts p join session_message m on m.id = p.message, json_each(p.data, '$.state.content') c
        where json_extract(p.data, '$.id') = :tool and ${IMAGE_WHERE} order by m.seq, p.ordinal, c.key limit 1 offset :index`,
    )
    .get({ session: sessionId, tool, index }) as { type: string; uri: string } | undefined
  if (found === undefined) return undefined
  if (!found.uri.startsWith('media:')) return { type: found.type, data: found.uri.slice(found.uri.indexOf(',') + 1) }
  const hash = found.uri.slice('media:'.length)
  if (!/^[0-9a-f]{64}$/.test(hash)) return undefined
  // Before the blobs folder the bytes were rows of `blob`, which OpenCode still reads and never moves.
  const legacy = hasTable(db, 'blob') ? (db.prepare('select data from blob where hash = ?').get(hash) as { data: Uint8Array } | undefined) : undefined
  return legacy === undefined ? { type: found.type, file: blobFile(dir, hash) } : { type: found.type, data: Buffer.from(legacy.data).toString('base64') }
}

export async function readImage(image: StoredImage | undefined): Promise<TranscriptImage | undefined> {
  if (image === undefined || 'data' in image) return image
  const bytes = await readFile(image.file).catch(() => undefined)
  return bytes === undefined ? undefined : { type: image.type, data: bytes.toString('base64') }
}

export function sessionsV2(db: DatabaseSync): SessionInfo[] {
  return db
    .prepare(`select id, coalesce(title, '') as title, directory, time_created as createdAt from session_v2 where parent_id is null`)
    .all() as unknown as SessionInfo[]
}

export function responsesV2(db: DatabaseSync): ResponseRow[] {
  const rows = db
    .prepare(
      `select m.id, m.session_id as session, s.parent_id as parent, coalesce(s.title, '') as title, m.time_created as at, m.type, ${ENVELOPE} as data, ${CWD} as cwd
         from session_message m join session_v2 s on s.id = m.session_id where m.type in ${RESPONSES}`,
    )
    .all() as unknown as (ResponseRow & { type: string; cwd: string })[]
  return rows.map(({ type, cwd, data, ...row }) => ({ ...row, data: messageData(type, data, cwd, row.at) }))
}

export function turnsV2(db: DatabaseSync, sessionId: string): TurnRow[] {
  const rows = db
    .prepare(
      `select m.id, (m.session_id <> :session) as sub, m.time_created as at, m.type, ${ENVELOPE} as data
         from session_message m
        where (m.session_id = :session or m.session_id in (select id from session_v2 where parent_id = :session))
          and (m.type = 'user' or m.type in ${RESPONSES})
        order by m.time_created, m.session_id, m.seq`,
    )
    .all({ session: sessionId }) as unknown as { id: string; sub: number; at: number; type: string; data: string }[]
  return rows.map(({ id, sub, at, type, data }) => {
    const text = type === 'user' ? json(data).text : undefined
    return { id, sub, at, data: messageData(type, data, null, at), text: typeof text === 'string' && text !== '' ? text : null }
  })
}

function json(text: string): Json {
  return object(JSON.parse(text))
}

function object(value: unknown): Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : {}
}
