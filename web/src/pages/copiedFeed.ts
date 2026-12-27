import type { FeedLine } from '../../../src/sessions/transcript.js'
import { fileName } from './feedLine.js'

/** How long a copy's transcript may stay missing before the window says it is not found: it took up to 8.5 s live. */
export const COPY_WAIT_MS = 30_000
/** How often it is asked for meanwhile: the service's word about the new file may come late or not at all. */
export const COPY_POLL_MS = 1_000

/** A line as two transcripts of one talk both give it. */
export const keyOf = (line: FeedLine) => JSON.stringify([line.at, line.kind, line.tool ?? line.text])

/**
 * The feed `held` of a session going on with `copy`, the transcript of the copy its resume made (EKR-238): the lines on
 * screen stay as they are and only what the copy added comes after them. A copy made after a compaction holds just the
 * talk's end, its kept messages behind the summary, so taking its lines instead would throw the reader off their place.
 * `null` — the copy's history is not all written yet; `late` — no more waiting for the rest of it.
 */
export function followCopy(held: FeedLine[], copy: FeedLine[], late = false): FeedLine[] | null {
  const last = held.at(-1)
  if (last === undefined) return copy.length > 0 || late ? copy : null
  if (copy.length === 0) return null
  const known = new Set(held.map(keyOf))
  const end = copy.findLastIndex((line) => known.has(keyOf(line)))
  const whole = copy.some((line) => line.at > last.at || keyOf(line) === keyOf(last))
  if (!whole && !late) return null
  return end < 0 ? copy : [...held, ...copy.slice(end + 1)]
}

/** Whose transcript a window's feed comes from: the addresses of its pictures and files name that session. */
export interface FeedSource {
  /** The first session of the talk on screen; its copies are the same talk. */
  talk: string
  /** The session whose transcript is read into the feed now. */
  session: string
  /** By a call's id or a sent file's name, the earlier session its line was read of: the copy may not have it. */
  earlier: ReadonlyMap<string, string>
}

export const sourceOf = (session: string): FeedSource => ({ talk: session, session, earlier: new Map() })

/** `source` once the feed goes on with the transcript of `copy`; `held` — the lines it keeps. */
export function sourceAfter(source: FeedSource, copy: string, held: FeedLine[]): FeedSource {
  const earlier = new Map(source.earlier)
  for (const line of held) {
    for (const key of [...(line.tool === undefined ? [] : [line.tool]), ...(line.files ?? []).map(fileName)]) {
      if (!earlier.has(key)) earlier.set(key, source.session)
    }
  }
  return { talk: source.talk, session: copy, earlier }
}
