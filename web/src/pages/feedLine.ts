import { plainNotes } from '../../../src/sessions/page-note.js'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import { formatSavedTokens } from '../format.js'
import { say, t } from '../i18n/index.js'

/** The last part of a path, by either separator; a folder's path may end with one. */
export function fileName(path: string): string {
  return path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? path
}

/** A line of the activity feed in its parts: an answer's answers and the user's words a line each, then the names of the files they sent. */
export function feedParts(line: FeedLine): { lines: string[]; files: string[] } {
  const answers = Object.entries(line.answers?.answers ?? {}).map(([question, answer]) => `${question} → ${answer}`)
  const text =
    line.kind === 'compact'
      ? t.session.compactLine(line.saved === undefined ? null : formatSavedTokens(line.saved))
      : line.notice === undefined ? plainNotes(line.text) : say(line.notice)
  return { lines: [...answers, text].filter((part) => part !== ''), files: (line.files ?? []).map(fileName) }
}
