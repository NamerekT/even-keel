import type { MemoryFact } from '../record.js'

const LINK = /\[[^\]]*\]\(([^)\s]+)\)/

/** `MEMORY.md` and its records at an earlier commit, as far as `reindex` asks about them. */
export interface IndexVersion {
  /** The frontmatter descriptions of the records changed since, by file, `''` for none; a file not here has not changed. */
  descriptions: ReadonlyMap<string, string>
  lines: ReadonlySet<string>
}

/** What the folder's index was before this sync (BTN-2429); the same version twice when only this copy changed. */
export interface IndexPast {
  /** The copy's last sync; `null` — it has not had one. */
  base: IndexVersion | null
  /** The network's side of this sync, tidied by the copy that pushed it. */
  network: IndexVersion
}

/**
 * `MEMORY.md` after a pull (BTN-1645): the union merge may have doubled lines, a file may have gone or come without its
 * line. Repeated lines go, a line about a file that is not there goes, a file without a line gets one at the end
 * (`- [name](file.md) — description`, by file name).
 *
 * The one line of a file, when it only links to it, takes the frontmatter's description only if that description has
 * changed since `past` (BTN-1675, BTN-2429), or if the line has no text; otherwise the text stays as it was written.
 * A line the network wrote along with or after its change of the description counts as described already. Without
 * `past` nothing is known to have changed. Of several lines about one file a changed description takes the one that
 * says it, otherwise the line written since the last sync stays, then the one that says the description, then the first
 * that explains the file. A file without a description of its own never takes a line's text away (EKR-265): the first
 * line of a file without frontmatter goes only to a line without a text. Every other line is a person's and stays.
 * `files` — every record file of the folder by its name, `MEMORY.md` itself not among them.
 */
export function reindex(text: string, files: ReadonlyMap<string, MemoryFact>, past: IndexPast | null = null): string {
  const lines = indexLines(text)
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
    const own = ownDescription(fact)
    const find = (fits: (line: string) => boolean) => at.find((index) => fits(kept[index]!))
    const says = (line: string) => own !== '' && describedAs(line, file) === own
    const differs = (version: IndexVersion | null | undefined) => (version?.descriptions.get(file) ?? own) !== own
    const changed = own !== '' && (differs(past?.base) || differs(past?.network))
    const written = past === null ? undefined : find((line) => texted(line, file) && writtenSince(line, past, changed))
    // The network's line stands for a changed description only when the change is the network's own.
    const settled = changed && differs(past?.network) ? undefined : written
    const keep = settled ?? find(says) ?? (changed ? undefined : find((line) => explained(line, file, own === '' ? description : ''))) ?? at[0]!
    for (const index of at) if (index !== keep) kept[index] = null
    const line = kept[keep]!
    if (description !== '' && ((changed && settled === undefined) || describedAs(line, file) === '')) kept[keep] = describedAnew(line, file, description)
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

/** The description a record's frontmatter gives, `''` — none: a file's first line (`guessed`) is not one. */
export function ownDescription(fact: Pick<MemoryFact, 'description' | 'guessed'>): string {
  return fact.guessed === true ? '' : fact.description.trim()
}

/**
 * The files whose lines `reindex` cannot settle without `past`: `doubled` — with several lines, `reworded` — with a text
 * that is not the record's own description.
 */
export function unsettled(text: string, files: ReadonlyMap<string, MemoryFact>): { doubled: Set<string>; reworded: Set<string> } {
  const lines = new Map<string, string>()
  const doubled = new Set<string>()
  const reworded = new Set<string>()
  for (const line of indexLines(text)) {
    const file = linkedFile(line)
    const fact = file === null ? undefined : files.get(file)
    if (file === null || fact === undefined) continue
    if ((lines.get(file) ?? line) !== line) doubled.add(file)
    lines.set(file, line)
    const own = ownDescription(fact)
    if (own !== '' && texted(line, file) && describedAs(line, file) !== own) reworded.add(file)
  }
  return { doubled, reworded }
}

export function indexLines(text: string): string[] {
  return text.replace(/\r\n/g, '\n').replace(/\n+$/, '').split('\n')
}

/** Whether the line came after the last sync; `byNetwork` — from the network. A first meeting has only the network's. */
function writtenSince(line: string, past: IndexPast, byNetwork: boolean): boolean {
  if (past.base === null) return past.network.lines.has(line)
  return !past.base.lines.has(line) && (!byNetwork || past.network.lines.has(line))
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

/** Whether the line only links to the record and has a text after the link. */
function texted(line: string, file: string): boolean {
  return linkingHead(line, file) !== null && describedAs(line, file) !== ''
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
