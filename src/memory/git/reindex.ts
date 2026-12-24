import type { MemoryFact } from '../record.js'

const LINK = /\[[^\]]*\]\(([^)\s]+)\)/

/**
 * `MEMORY.md` after a pull (BTN-1645): the union merge may have doubled lines, a file may have gone or come without its
 * line. Repeated lines go, a line about a file that is not there goes, a file without a line gets one at the end
 * (`- [name](file.md) — description`, by file name). Of several lines about one file the one whose text after the
 * link is the file's frontmatter description stays, otherwise the first; the one that stays, when it only links to the
 * file, gets the frontmatter's description (BTN-1675: a hand edit of the record left the old one). A file without such a
 * description never takes a line's text away (EKR-265): the first line that explains the file stays as it is, and the
 * first line of a file without frontmatter goes only to a line without a text. Every other line is a person's and stays.
 * `files` — every record file of the folder by its name, `MEMORY.md` itself not among them.
 */
export function reindex(text: string, files: ReadonlyMap<string, MemoryFact>): string {
  const lines = text.replace(/\r\n/g, '\n').replace(/\n+$/, '').split('\n')
  const seen = new Set<string>()
  const kept: (string | null)[] = []
  const byFile = new Map<string, number[]>()
  for (const line of lines) {
    if (line.trim() !== '') {
      if (seen.has(line)) continue
      seen.add(line)
    }
    const file = linkedFile(line)
    if (file === null) {
      kept.push(line)
      continue
    }
    if (!files.has(file)) continue
    byFile.set(file, [...(byFile.get(file) ?? []), kept.length])
    kept.push(line)
  }
  for (const [file, at] of byFile) {
    const fact = files.get(file)!
    const description = fact.description.trim()
    const own = description !== '' && fact.guessed !== true
    const fits = (line: string) => (own ? describedAs(line, file) === description : explained(line, file, description))
    const keep = at.find((index) => fits(kept[index]!)) ?? at[0]!
    for (const index of at) if (index !== keep) kept[index] = null
    const line = kept[keep]!
    if (own || (description !== '' && describedAs(line, file) === '')) kept[keep] = describedAnew(line, file, description)
  }
  const missing = [...files.keys()].filter((file) => !byFile.has(file)).sort()
  const out = kept.filter((line): line is string => line !== null)
  while (out.length > 0 && out[out.length - 1]!.trim() === '') out.pop()
  for (const file of missing) out.push(indexFileLine(file, files.get(file)!))
  return out.length === 0 ? '' : `${out.join('\n')}\n`
}

export function indexFileLine(file: string, fact: Pick<MemoryFact, 'name' | 'description'>): string {
  return `- [${fact.name}](${file})${fact.description === '' ? '' : ` — ${fact.description}`}`
}

/** The record file a line of the index links to; `null` — a person's free line, or a link out of the folder. */
function linkedFile(line: string): string | null {
  const match = LINK.exec(line)
  if (match === null) return null
  const target = match[1]!
  return target.endsWith('.md') && !target.includes('/') && !target.includes('\\') && !target.includes(':') ? target : null
}

/**
 * A line that only links to its record (`- [text](file.md)`, then nothing or a dash and a description) is the index's
 * own and gets the description, its link text kept; a line with other words around the link is a person's.
 */
function describedAnew(line: string, file: string, description: string): string {
  const head = linkingHead(line, file)
  return head === null ? line : `${head} — ${description}`
}

/** The line up to the end of its link when it only links to the record, `null` — a person's line. */
function linkingHead(line: string, file: string): string | null {
  const link = `](${file})`
  const head = line.slice(0, line.indexOf(link) + link.length)
  if (!/^\s*(?:[-*+]\s+)?\[[^\]]*\]\([^)]*\)$/.test(head)) return null
  const tail = line.slice(head.length)
  return tail.trim() === '' || /^\s*[—–-]/.test(tail) ? head : null
}

/** Whether the line says more of the record than its link and `guess`, the first line of its file. */
function explained(line: string, file: string, guess: string): boolean {
  if (linkingHead(line, file) === null) return true
  const text = describedAs(line, file)
  return text !== '' && text !== guess
}

function describedAs(line: string, file: string): string {
  const link = `](${file})`
  return line
    .slice(line.indexOf(link) + link.length)
    .replace(/^\s*[—–-]\s*/, '')
    .trim()
}
