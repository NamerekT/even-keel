import { readCommandOutput } from './command-output.js'
import { parseEntry, type Entry } from './entry.js'
import type { Fold } from './fold-cache.js'
import { expandPromptFile } from './prompt-file.js'
import { TranscriptFold, type FeedLine, type TranscriptSummary } from './transcript.js'

/** The first lines of a copied session's feed, those of the sessions before it, and the ids of the entries they cover. */
interface Earlier {
  lines: FeedLine[]
  entries: ReadonlySet<string>
}

/** A whole transcript with what joins it to the sessions it was copied from. */
export interface LinkedTranscript {
  transcript: TranscriptSummary
  /** The `uuid` of each entry, in the file's order: a line's is at `FeedLine.entry - 1`. */
  uuids: readonly string[]
  /** The sessions this one is a copy of, the oldest first, as its `derived-from` entry names them. */
  ancestors: readonly string[]
  /** Kept with the fold, so that the count of the earlier lines never changes under an open window (`?after=`). */
  kept: { earlier?: Promise<Earlier> }
}

/** Folds a whole transcript once for both reads of it: the session's own lines and those with the earlier sessions'. */
export class LinkedFold implements Fold<LinkedTranscript> {
  private readonly transcript: TranscriptFold
  private readonly uuids: string[] = []
  private readonly ancestors: string[] = []
  private readonly kept: LinkedTranscript['kept'] = {}

  constructor(results: boolean) {
    this.transcript = new TranscriptFold(Infinity, true, expandPromptFile, { results, output: readCommandOutput })
  }

  push(line: string): void {
    const entry = parseEntry(line)
    if (entry === undefined) return
    if (typeof entry.uuid === 'string' && entry.isSidechain !== true) this.uuids.push(entry.uuid)
    if (entry.type === 'derived-from') {
      for (const id of forkedFrom(entry)) if (!this.ancestors.includes(id)) this.ancestors.push(id)
    }
    this.transcript.pushEntry(entry)
  }

  summary(): LinkedTranscript {
    return { transcript: this.transcript.summary(), uuids: this.uuids, ancestors: this.ancestors, kept: this.kept }
  }
}

/** The sessions a `derived-from` entry says this one was forked from; `via: compact` names a session that compacted itself. */
function forkedFrom(entry: Entry & { sessions?: unknown }): string[] {
  if (!Array.isArray(entry.sessions)) return []
  return (entry.sessions as Array<{ type?: unknown; id?: unknown; via?: unknown } | null>).flatMap((each) =>
    each?.type === 'claude_code_session' && each.via === 'fork' && typeof each.id === 'string' && each.id !== entry.sessionId ? [each.id] : [],
  )
}

/**
 * The feed of `own` with the lines of the sessions it was copied from before its own (EKR-243). `claude --bg --resume`
 * may go on in a copy under a new id, and after a compaction the CLI puts only the last one, the messages it kept and
 * what came after into the copy's file. The entries both files have carry the same `uuid`. An earlier session that is
 * gone or unreadable is passed over.
 */
export async function withEarlier(own: LinkedTranscript, read: (sessionId: string) => Promise<LinkedTranscript | undefined>): Promise<FeedLine[]> {
  if (own.ancestors.length === 0) return own.transcript.feed
  const { lines, entries } = await (own.kept.earlier ??= earlierOf(own, read))
  return [...lines, ...own.transcript.feed.filter((line) => !entries.has(uuidOf(own, line) ?? ''))]
}

async function earlierOf(own: LinkedTranscript, read: (sessionId: string) => Promise<LinkedTranscript | undefined>): Promise<Earlier> {
  const later = new Set(own.uuids)
  const found: Array<{ id: string; session: LinkedTranscript; upTo: number }> = []
  for (const id of [...own.ancestors].reverse()) {
    const session = await read(id).catch(() => undefined)
    if (session === undefined) continue
    // Past the last entry a later session has, this one went on by itself. None in common: the session between is gone.
    const last = session.uuids.findLastIndex((uuid) => later.has(uuid))
    found.unshift({ id, session, upTo: last < 0 ? session.uuids.length : last + 1 })
    for (const uuid of session.uuids) later.add(uuid)
  }
  const lines: FeedLine[] = []
  const entries = new Set<string>()
  for (const { id, session, upTo } of found) {
    for (const line of session.transcript.feed) {
      const uuid = uuidOf(session, line)
      if (uuid !== undefined && line.entry! <= upTo && !entries.has(uuid)) lines.push({ ...line, earlier: id })
    }
    for (const uuid of session.uuids.slice(0, upTo)) entries.add(uuid)
  }
  return { lines, entries }
}

const uuidOf = (session: LinkedTranscript, line: FeedLine): string | undefined => (line.entry === undefined ? undefined : session.uuids[line.entry - 1])
