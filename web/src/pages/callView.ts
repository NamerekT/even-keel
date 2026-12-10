/** What the chat's opened call (BTN-2079) makes of a call's arguments and output before it draws them. */

/** A file's path as the call's line shows it: the folder muted, the name plain; from the working folder when inside it. */
export function pathParts(path: string, workdir: string | null): { folder: string; name: string } {
  const slashed = path.replaceAll('\\', '/')
  const root = workdir === null ? '' : workdir.replaceAll('\\', '/').replace(/\/+$/, '') + '/'
  const shown = root !== '/' && root !== '' && slashed.toLowerCase().startsWith(root.toLowerCase()) ? slashed.slice(root.length) : slashed
  const cut = shown.lastIndexOf('/') + 1
  return { folder: shown.slice(0, cut), name: shown.slice(cut) }
}

/** Where a search looked, from the working folder; `null` — the working folder itself. */
export function scopeText(scope: string, workdir: string | null): string | null {
  const same = workdir !== null && scope.replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase() === workdir.replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase()
  if (same) return null
  const { folder, name } = pathParts(scope, workdir)
  return folder + name
}

export interface NumberedLine {
  number: number
  text: string
}

const NUMBERED = /^\s*(\d+)(?:→|\t)(.*)$/

/** A read's output as lines with their numbers: Claude's own (`   30→text`, `30\ttext`), else counted from `from`. */
export function numberedLines(output: string, from: number): NumberedLine[] {
  const lines = output.replace(/\n$/, '').split('\n')
  const parsed = lines.map((line) => NUMBERED.exec(line))
  if (parsed.every((match) => match !== null)) return parsed.map((match) => ({ number: Number(match![1]), text: match![2]! }))
  return lines.map((text, index) => ({ number: from + index, text }))
}

export interface GrepGroup {
  file: string
  /** The lines found in it; none for a search that lists files. */
  hits: NumberedLine[]
}

const HIT = /^(.*?):(\d+):(.*)$/
const CONTEXT = /^(\d+)-(.*)$/

/**
 * A search's output by file: `path:line:text` lines, the `path-line-text` lines of context around them (a path of a
 * file found already, so a dash in a name never splits it), or a list of files; `null` — none of either.
 */
export function grepGroups(output: string): GrepGroup[] | null {
  const lines = output.replace(/\n$/, '').split('\n')
  const listed = /^Found \d+ files?/.exec(lines[0] ?? '')
  if (listed !== null) return lines.slice(1).filter((line) => line !== '').map((file) => ({ file, hits: [] }))
  const groups: GrepGroup[] = []
  const contextOf = (line: string) => {
    for (const { file } of groups) {
      const rest = line.startsWith(`${file}-`) ? CONTEXT.exec(line.slice(file.length + 1)) : null
      if (rest !== null) return [line, file, rest[1], rest[2]]
    }
    return null
  }
  for (const line of lines) {
    if (line === '' || line === '--') continue
    const hit = HIT.exec(line) ?? contextOf(line)
    if (hit === null) return null
    const [, file, number, text] = hit
    const last = groups.at(-1)
    const group: GrepGroup = last !== undefined && last.file === file ? last : { file: file!, hits: [] }
    if (group !== last) groups.push(group)
    group.hits.push({ number: Number(number), text: text! })
  }
  return groups.length === 0 ? null : groups
}

export interface Piece {
  text: string
  hit: boolean
}

/** A line split at what the search's pattern finds in it; a pattern that is no expression marks nothing. */
export function marked(text: string, pattern: string, ignoreCase: boolean): Piece[] {
  let found: RegExp
  try {
    found = new RegExp(pattern, ignoreCase ? 'gi' : 'g')
  } catch {
    return [{ text, hit: false }]
  }
  const pieces: Piece[] = []
  let at = 0
  for (const match of text.matchAll(found)) {
    if (match[0] === '') continue
    if (match.index > at) pieces.push({ text: text.slice(at, match.index), hit: false })
    pieces.push({ text: match[0], hit: true })
    at = match.index + match[0].length
  }
  if (at < text.length || pieces.length === 0) pieces.push({ text: text.slice(at), hit: false })
  return pieces
}

export interface DiffLine {
  kind: '+' | '-' | ' '
  text: string
}

export interface Hunk {
  /** A unified diff's `@@ … @@` line. */
  head?: string
  lines: DiffLine[]
}

/**
 * The change a call makes, as hunks: a unified `diff` (Codex's file change, Copilot's patch), an edit's `old_string` and
 * `new_string`, each of `edits`, or a written file's `content`; `null` — the call changes no text.
 */
export function diffOf(input: Record<string, unknown> | undefined): Hunk[] | null {
  if (input === undefined) return null
  if (typeof input.diff === 'string') return unified(input.diff)
  if (Array.isArray(input.edits)) {
    const hunks = input.edits.flatMap((edit) => (isEdit(edit) ? [editHunk(edit.old_string, edit.new_string)] : []))
    return hunks.length === 0 ? null : hunks
  }
  if (isEdit(input)) return [editHunk(input.old_string, input.new_string)]
  if (typeof input.content === 'string') return [{ lines: linesOf(input.content).map((text) => ({ kind: '+', text })) }]
  return null
}

function isEdit(value: unknown): value is { old_string: string; new_string: string } {
  const edit = value as { old_string?: unknown; new_string?: unknown } | null
  return typeof edit?.old_string === 'string' && typeof edit.new_string === 'string'
}

const linesOf = (text: string) => (text === '' ? [] : text.replace(/\n$/, '').split('\n'))

function editHunk(before: string, after: string): Hunk {
  const old = linesOf(before)
  const now = linesOf(after)
  let head = 0
  while (head < old.length && head < now.length && old[head] === now[head]) head += 1
  let tail = 0
  while (tail < old.length - head && tail < now.length - head && old[old.length - 1 - tail] === now[now.length - 1 - tail]) tail += 1
  const context = (text: string): DiffLine => ({ kind: ' ', text })
  return {
    lines: [
      ...old.slice(0, head).map(context),
      ...old.slice(head, old.length - tail).map((text): DiffLine => ({ kind: '-', text })),
      ...now.slice(head, now.length - tail).map((text): DiffLine => ({ kind: '+', text })),
      ...old.slice(old.length - tail).map(context),
    ],
  }
}

function unified(diff: string): Hunk[] {
  const hunks: Hunk[] = []
  for (const line of linesOf(diff)) {
    if (/^(---|\+\+\+|\*\*\*|diff |index )/.test(line)) continue
    if (line.startsWith('@@')) {
      hunks.push({ head: line, lines: [] })
      continue
    }
    if (hunks.length === 0) hunks.push({ lines: [] })
    const kind = line[0] === '+' || line[0] === '-' ? line[0] : ' '
    hunks.at(-1)!.lines.push({ kind, text: kind === ' ' && line[0] !== ' ' ? line : line.slice(1) })
  }
  return hunks
}
