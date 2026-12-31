import { readFile } from 'node:fs/promises'
import type { Db, Queryable } from '../storage/database.js'
import type { HandoffReason } from './prompts.js'

const NOTE_LIMIT = 512 * 1024

export type SnapshotReason = 'relay' | 'restart' | 'checkpoint' | 'unblocked' | 'unskipped'

/** What a handoff gave the new session, kept for Tally: the note gets overwritten by the next handoff and goes with the worktree. */
export interface HandoffSnapshot {
  at: string
  task: string
  sessionId: string
  previous: string
  reason: SnapshotReason
  prompt: string
  notePath: string | null
  note: string | null
}

/** The launch journal's word for the handoff reason. */
export function snapshotReason(reason: HandoffReason): SnapshotReason {
  if (reason === 'message' || reason === 'relaunch' || reason === 'recovered') return 'restart'
  return reason === 'limit' || reason === 'mainFixed' || reason === 'review' || reason === 'landing' || reason === 'returned' ? 'relay' : reason
}

export async function readNote(path: string | null): Promise<string | null> {
  if (path === null) return null
  try {
    const text = await readFile(path, 'utf8')
    return text.length > NOTE_LIMIT ? text.slice(0, NOTE_LIMIT) : text
  } catch {
    return null
  }
}

export async function saveSnapshot(db: Db, snapshot: HandoffSnapshot): Promise<void> {
  const { at, task, sessionId, previous, reason, prompt, notePath, note } = snapshot
  await db.query(
    `insert into handoffs (session_id, at, task, previous, reason, prompt, note_path, note) values ($1, $2, $3, $4, $5, $6, $7, $8)
     on conflict (session_id) do update set at = excluded.at, task = excluded.task, previous = excluded.previous, reason = excluded.reason,
       prompt = excluded.prompt, note_path = excluded.note_path, note = excluded.note`,
    [sessionId, at ?? null, task ?? null, previous ?? null, reason ?? null, prompt ?? null, notePath ?? null, note ?? null],
  )
}

const COLUMNS = 'session_id, at, task, previous, reason, prompt, note_path'

/**
 * A snapshot kept without its note (BTN-2549) takes the task's kept note whose text the prompt holds, the longest such:
 * a handoff that carried none gets none.
 */
const PROMPT_NOTE = `(select n.note from handoff_notes n
  where n.task = h.task and btrim(n.note, E' \\t\\r\\n') <> '' and strpos(h.prompt, btrim(n.note, E' \\t\\r\\n')) > 0
  order by length(n.note) desc, n.id desc limit 1)`

/** The saved snapshots, oldest first; a snapshot imported from an older file may lack fields. */
export const readSnapshots = (db: Queryable): Promise<HandoffSnapshot[]> => select(db, 'note')

/** The snapshots for Tally, the notes of the old ones filled in. */
export const readNotedSnapshots = (db: Queryable): Promise<HandoffSnapshot[]> => select(db, `coalesce(note, ${PROMPT_NOTE}) as note`)

async function select(db: Queryable, note: string): Promise<HandoffSnapshot[]> {
  const { rows } = await db.query<Record<string, string | null>>(
    `select ${COLUMNS}, ${note} from handoffs h order by at nulls first, session_id`,
  )
  return rows.map((row) => ({
    at: row.at!,
    task: row.task!,
    sessionId: row.session_id!,
    previous: row.previous!,
    reason: row.reason as SnapshotReason,
    prompt: row.prompt!,
    notePath: row.note_path!,
    note: row.note!,
  }))
}
