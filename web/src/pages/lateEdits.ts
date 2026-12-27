import type { Feed, FeedLine } from '../../../src/sessions/feed.js'

/** `lines` with the files a later read says their shell calls changed (`Feed.edits`, by call id); the same array when none is new. */
export function withEdits(lines: FeedLine[], edits: Feed['edits']): FeedLine[] {
  if (edits === undefined) return lines
  let changed = false
  const next = lines.map((line) => {
    const edit = line.kind === 'tool' && line.tool !== undefined ? edits[line.tool] : undefined
    if (edit === undefined || line.edit !== undefined) return line
    changed = true
    return { ...line, edit }
  })
  return changed ? next : lines
}
