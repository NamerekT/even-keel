import { expandPromptFile } from '../sessions/prompt-file.js'
import { TranscriptFold, type FeedLine } from '../sessions/transcript.js'

/** A raw transcript record Tally keeps (`lines` with its `line_raws`): only records with a `uuid`, strings cut. */
export interface ArchivedRow {
  /** ISO, `null` — the record had no time. */
  at: string | null
  raw: Record<string, unknown>
}

/** A session's feed rebuilt from Tally's copy (BTN-1782), for a session whose machine is off the link. */
export interface ArchivedFeed {
  lines: FeedLine[]
  /** The folder the session ran in, by its records: the project check of a session the hub knows only by its folder. */
  workdir: string | null
  /** The time of the newest record kept, ISO: the copy is as of then. */
  last: string | null
}

/**
 * Tally keeps no place in the file, so the records go by time; records of one time go after the one they answer
 * (`parentUuid`), as the CLI writes them.
 */
export function archiveOrder<T extends ArchivedRow>(rows: readonly T[]): T[] {
  const sorted = [...rows].sort((a, b) => (a.at ?? '').localeCompare(b.at ?? ''))
  const ordered: T[] = []
  for (let start = 0; start < sorted.length; ) {
    let end = start + 1
    while (end < sorted.length && sorted[end]!.at === sorted[start]!.at) end++
    const group = sorted.slice(start, end)
    while (group.length > 0) {
      const waiting = new Set(group.map((row) => row.raw.uuid))
      const index = group.findIndex((row) => !waiting.has(row.raw.parentUuid))
      ordered.push(...group.splice(index === -1 ? 0 : index, 1))
    }
    start = end
  }
  return ordered
}

/**
 * The feed of the archived records through the fold the live read uses, so the lines and their numbers (`FeedLine.entry`,
 * by records with a `uuid`) are those of the transcript up to the newest record kept.
 */
export function foldArchived(rows: readonly ArchivedRow[], results = false): ArchivedFeed {
  const fold = new TranscriptFold(Infinity, true, expandPromptFile, { results })
  let last: string | null = null
  for (const row of archiveOrder(rows)) {
    fold.push(JSON.stringify(row.raw))
    if (row.at !== null) last = row.at
  }
  const summary = fold.summary()
  return { lines: summary.feed, workdir: summary.workdir, last }
}
