import { isPlainPath, type FilePiece } from './file-model.js'
import { headingParts } from './files.js'

// What a long file is made of (BTN-2523), read by the left edge of its lines: no parser of any language is worth its
// weight here. A file of a style nobody expected gives fewer or rougher pieces, never a failure.

const utf8 = (text: string): number => Buffer.byteLength(text, 'utf8')
const bySize = (measure: 'lines' | 'bytes') => (a: FilePiece, b: FilePiece) => b[measure] - a[measure] || a.line - b.line

/** The lines `from`…`to` of a text as a piece, counted from 0. */
const pieceOf = (name: string, lines: readonly string[], from: number, to: number): FilePiece => ({
  name,
  line: from + 1,
  lines: to - from + 1,
  // The line end of each, the last line of the file included.
  bytes: utf8(`${lines.slice(from, to + 1).join('\n')}\n`),
})

/** The lines of a text; the line end it finishes with begins no line of its own. */
export function linesOf(text: string): string[] {
  const lines = text.split('\n').map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line))
  if (lines.at(-1) === '') lines.pop()
  return lines
}

/** The sections by `#` and `##`, the biggest first; the text before the first one is `''`. `null` — no headings. */
export function markdownPieces(text: string): FilePiece[] | null {
  const lines = linesOf(text)
  const parts = headingParts(text)
  if (!parts.some((part) => part.title !== '')) return null
  return parts
    .map((part, at) => pieceOf(part.title, lines, part.line - 1, (parts[at + 1]?.line ?? lines.length + 1) - 2))
    .filter((piece) => piece.name !== '' || lines.slice(0, piece.lines).some((line) => line.trim() !== ''))
    .sort(bySize('bytes'))
}

const RECORD = /^[-*+]\s+(.*)$/
const RECORD_LINK = /^\[([^\]]+)\]\(([^)\s]+)\)/

/** The records of the memory's index, the longest first, each with the file it leads to. `null` — no list in it. */
export function indexPieces(text: string): FilePiece[] | null {
  const lines = linesOf(text)
  const found: FilePiece[] = []
  for (let at = 0; at < lines.length; at += 1) {
    const record = RECORD.exec(lines[at]!)?.[1]
    if (record === undefined) continue
    let end = at
    while (/^\s+\S/.test(lines[end + 1] ?? '')) end += 1
    const link = RECORD_LINK.exec(record)
    const file = link === null ? null : memoryFileOf(link[2]!)
    found.push({ ...pieceOf(link?.[1] ?? record, lines, at, end), ...(file !== null && { file }) })
    at = end
  }
  return found.length === 0 ? null : found.sort(bySize('bytes'))
}

/** A link of the index as a path in the memory's folder; `null` — it leads elsewhere. */
function memoryFileOf(link: string): string | null {
  let path: string
  try {
    path = decodeURIComponent(link.replace(/#.*$/, '').replace(/^\.\//, ''))
  } catch {
    return null
  }
  return isPlainPath(path) && /\.md$/i.test(path) ? path : null
}

/** What a line declares: `inside` — whose lines in it are worth naming when it takes most of the file. */
interface Declared {
  name: string
  inside?: 'members' | 'declarations'
}

interface Language {
  declared: (line: string) => Declared | null
  /** Lines that belong to what follows them: comments, decorators, attributes. */
  aside: RegExp
  /** Block comments and texts between backticks are told from code. */
  masked?: 'comments' | 'texts'
  /** A line that goes on with the one before it, at the same edge. */
  goesOn?: (previous: string) => boolean
}

const CONTROL = new Set(['if', 'else', 'for', 'foreach', 'while', 'do', 'switch', 'return', 'throw', 'try', 'catch', 'finally', 'using', 'await', 'yield', 'new', 'delete', 'super', 'this', 'import', 'package', 'from', 'case', 'default', 'break', 'continue', 'lock', 'when', 'elif', 'with', 'assert', 'raise', 'pass'])

const MODIFIERS =
  /^(?:(?:export|default|declare|public|private|protected|internal|fileprivate|static|async|readonly|override|abstract|virtual|sealed|final|open|partial|suspend|inline|unsafe|extern|required|volatile|transient|synchronized|mutating|lazy|weak|accessor|get|set|data|const|pub(?:\([^)]*\))?)\s+)+/

const C_STYLE = /^\s*(?:\/\/|\/\*|\*|@\w|\[)/
const HASH_STYLE = /^\s*(?:#|@\w)/
const DASH_STYLE = /^\s*--/

const TEST_BLOCK = /^(describe|suite|context|it|test)\b[^'"`]*\(\s*(['"`])(.+?)\2\s*,/
const JS_DECLARATION = /^(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(function|class|interface|type|enum|namespace|module|const\s+enum|const|let|var)\b\s*\*?\s*([\w$]+|\{[^}]*\}|\[[^\]]*\])/

function javaScript(line: string): Declared | null {
  const test = TEST_BLOCK.exec(line)
  if (test !== null) return { name: test[3]!, ...(/^(?:describe|suite|context)$/.test(test[1]!) && { inside: 'declarations' }) }
  const found = JS_DECLARATION.exec(line)
  if (found !== null) {
    const [, word, name] = found
    if (word === 'class' || word === 'interface' || (/^(?:const|let|var)$/.test(word!) && /=\s*\{\s*$/.test(line))) return { name: name!, inside: 'members' }
    return { name: name!, ...(/^(?:namespace|module)$/.test(word!) && { inside: 'declarations' }) }
  }
  if (/^export\s+default\b/.test(line)) return { name: 'default', ...(/\{\s*$/.test(line) && { inside: 'members' }) }
  const exported = /^(?:module\.)?exports(?:\.([\w$]+))?\s*=/.exec(line)
  return exported === null ? null : { name: exported[1] ?? 'exports' }
}

const CONTAINER = /^(namespace|class|interface|struct|enum(?:\s+class)?|record(?:\s+struct|\s+class)?|object|trait|extension|protocol|union|actor|mixin|companion\s+object)\b\s*([\w.:$]*)/
const NAMED = /^(?:fun|func|function|def|val|var|let|type|typealias|macro)\s+(?:\([^)]*\)\s*)?(?:<[^>]*>\s*)?([\w$.]+)/
/** `ReturnType name(…`: the name stands right before the first bracket, a type before it. */
const C_FUNCTION = /^[\w$<>[\],.?*&:~\s]+?[\s*&]([\w$:~]+)\s*(?:<[^>()]*>)?\s*\([^;]*$/

function braces(line: string): Declared | null {
  const text = line.replace(MODIFIERS, '')
  const container = CONTAINER.exec(text)
  if (container !== null) return /;\s*$/.test(text) ? null : { name: container[2] || container[1]!, inside: container[1] === 'namespace' ? 'declarations' : 'members' }
  const named = NAMED.exec(text)
  if (named !== null) return { name: named[1]! }
  if (CONTROL.has(/^\w*/.exec(text)![0])) return null
  const called = C_FUNCTION.exec(text)
  return called === null ? null : { name: called[1]! }
}

function rust(line: string): Declared | null {
  const impl = /^(?:unsafe\s+)?impl\b\s*(?:<[^>]*>\s*)?(.+?)\s*(?:where\b.*)?\{?\s*$/.exec(line)
  if (impl !== null) return { name: `impl ${impl[1]}`, inside: 'members' }
  const found = /^(?:pub(?:\([^)]*\))?\s+)?(?:(?:async|unsafe|const|extern\s+"[^"]*")\s+)*(fn|struct|enum|trait|mod|union|static|const|type|macro_rules!)\s+(?:mut\s+)?(\w+)/.exec(line)
  if (found === null) return null
  return { name: found[2]!, ...(found[1] === 'trait' ? { inside: 'members' } : found[1] === 'mod' ? { inside: 'declarations' } : {}) }
}

function python(line: string): Declared | null {
  const found = /^(?:async\s+)?(def|class)\s+(\w+)/.exec(line)
  if (found !== null) return { name: found[2]!, ...(found[1] === 'class' && { inside: 'members' }) }
  const value = /^(\w+)\s*(?::[^=]+)?=(?!=)/.exec(line)
  return value === null ? null : { name: value[1]! }
}

const named = (pattern: RegExp) => (line: string): Declared | null => {
  const found = pattern.exec(line)
  return found === null ? null : { name: found.slice(1).find((group) => group !== undefined)! }
}

const styles = (line: string): Declared | null => ({ name: line.replace(/\s*[{,]\s*$/, '') })

const JAVA_SCRIPT: Language = { declared: javaScript, aside: C_STYLE, masked: 'texts' }
const BRACES: Language = { declared: braces, aside: C_STYLE, masked: 'comments' }
const STYLES: Language = { declared: styles, aside: /^\s*\/\*/, masked: 'comments', goesOn: (previous) => /,\s*$/.test(previous) }

const LANGUAGES: Record<string, Language> = {
  ...Object.fromEntries(['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs'].map((each) => [each, JAVA_SCRIPT])),
  ...Object.fromEntries(['java', 'kt', 'kts', 'scala', 'groovy', 'swift', 'php', 'dart', 'cs', 'go'].map((each) => [each, BRACES])),
  ...Object.fromEntries(['c', 'h', 'cc', 'cpp', 'cxx', 'hpp', 'hh'].map((each) => [each, { ...BRACES, aside: /^\s*(?:\/\/|\/\*|\*|#|\[)/ }])),
  ...Object.fromEntries(['css', 'scss', 'sass', 'less'].map((each) => [each, STYLES])),
  rs: { declared: rust, aside: /^\s*(?:\/\/|\/\*|\*|#)/, masked: 'comments' },
  py: { declared: python, aside: HASH_STYLE },
  rb: { declared: named(/^(?:class|module|def)\s+([\w.:?!]+)/), aside: HASH_STYLE },
  lua: { declared: named(/^(?:local\s+)?function\s+([\w.:]+)/), aside: DASH_STYLE },
  sql: { declared: named(/^create\s+(?:or\s+(?:replace|alter)\s+)?(?:\w+\s+)*?(?:table|view|function|procedure|index|trigger|type)\s+(?:if\s+not\s+exists\s+)?([\w."[\]]+)/i), aside: DASH_STYLE },
  ...Object.fromEntries(['sh', 'bash', 'zsh'].map((each) => [each, { declared: named(/^(?:function\s+([\w:.-]+)|([\w:.-]+)\s*\(\))/), aside: HASH_STYLE }])),
  ...Object.fromEntries(['ps1', 'psm1'].map((each) => [each, { declared: named(/^(?:function|filter|class)\s+([\w:-]+)/i), aside: HASH_STYLE }])),
}

/** What stands in a class or an object: a method, a field, a key. */
function member(line: string): Declared | null {
  const text = line.trim().replace(MODIFIERS, '')
  if (CONTROL.has(/^\w*/.exec(text)![0])) return null
  const key = /^(['"])(.+?)\1\s*[:(]/.exec(text)
  if (key !== null) return { name: key[2]! }
  const named = /^(?:(?:def|fn|func|fun|function|val|var|let)\s+)?\*?(#?[\w$]+)\s*[?!]?\s*(?:<[^(]*>\s*)?(?:[(:=;{]|$)/.exec(text)
  if (named !== null) return { name: named[1]! }
  const typed = /^[\w$<>[\],.?*&:\s]+?[\s*&]([\w$~]+)\s*(?:<[^>()]*>)?\s*(?:[({=;]|$)/.exec(text)
  return typed === null ? null : { name: typed[1]! }
}

/** How far a line stands from the left edge; a tab is one step. */
const edgeOf = (line: string): number => line.length - line.trimStart().length

/** Lines that begin inside a text between backticks or a block comment. */
type Mask = ReadonlyArray<'text' | 'comment' | undefined>

function maskOf(lines: readonly string[], texts: boolean): Mask {
  const mask: ('text' | 'comment' | undefined)[] = []
  // The brackets open in each `${…}` around the place; empty — outside any text.
  const holes: number[] = []
  let within: 'text' | 'comment' | undefined
  for (const line of lines) {
    mask.push(within)
    for (let at = 0; at < line.length; at += 1) {
      const char = line[at]!
      if (within === 'comment') {
        if (char === '*' && line[at + 1] === '/') {
          within = undefined
          at += 1
        }
      } else if (within === 'text') {
        if (char === '\\') at += 1
        else if (char === '`') within = undefined
        else if (char === '$' && line[at + 1] === '{') {
          holes.push(0)
          within = undefined
          at += 1
        }
      } else if (char === '/' && line[at + 1] === '*') {
        within = 'comment'
        at += 1
      } else if (char === '/' && line[at + 1] === '/') break
      else if (char === '"' || char === "'") at = pastQuote(line, at, char)
      else if (!texts) continue
      else if (char === '`') within = 'text'
      else if (char === '/' && /(?:^|[=(,:;!&|?{}[>]|\breturn)\s*$/.test(line.slice(0, at))) at = pastPattern(line, at)
      else if (holes.length > 0 && char === '{') holes[holes.length - 1]! += 1
      else if (holes.length > 0 && char === '}') {
        if (holes.at(-1) === 0) {
          holes.pop()
          within = 'text'
        } else holes[holes.length - 1]! -= 1
      }
    }
  }
  return mask
}

/** The end of a quoted text; one that does not close on its line is no text (`don't`). */
function pastQuote(line: string, from: number, quote: string): number {
  for (let at = from + 1; at < line.length; at += 1) {
    if (line[at] === '\\') at += 1
    else if (line[at] === quote) return at
  }
  return from
}

function pastPattern(line: string, from: number): number {
  let group = false
  for (let at = from + 1; at < line.length; at += 1) {
    const char = line[at]
    if (char === '\\') at += 1
    else if (char === '[') group = true
    else if (char === ']') group = false
    else if (char === '/' && !group) return at
  }
  return from
}

interface Found extends Declared {
  /** Lines from 0, both included. */
  from: number
  to: number
}

/** The declarations of `lines[from…to]` that stand at `edge`. */
function declarationsOf(language: Language, declared: (line: string) => Declared | null, lines: readonly string[], mask: Mask, from: number, to: number, edge: number): Found[] {
  const found: Found[] = []
  let open: { said: Declared; from: number; closed: boolean } | null = null
  const finish = (before: number) => {
    if (open === null) return
    let end = before
    while (end > open.from && mask[end] !== 'text' && (lines[end]!.trim() === '' || mask[end] === 'comment' || language.aside.test(lines[end]!))) end -= 1
    found.push({ ...open.said, from: open.from, to: end })
    open = null
  }
  let previous = ''
  for (let at = from; at <= to; at += 1) {
    const line = lines[at]!
    if (line.trim() === '' || mask[at] !== undefined || edgeOf(line) > edge || language.aside.test(line)) continue
    // The end of what holds them.
    if (edgeOf(line) < edge) {
      finish(at - 1)
      continue
    }
    const goesOn = language.goesOn?.(previous) === true
    previous = line
    if (goesOn) continue
    const text = line.trimStart()
    if (/^[)\]}]/.test(text) || /^end\b/.test(text)) {
      if (open !== null) open.closed = true
      continue
    }
    if (text.startsWith('{')) continue
    const said = declared(text)
    if (said !== null) {
      finish(at - 1)
      open = { said, from: at, closed: false }
    } else if (open?.closed === true) finish(at - 1)
  }
  finish(to)
  return found
}

const DEEPEST = 4
/** The share of a declaration a part of it must take to be worth naming. */
const WORTH = 0.02

/** What is inside a declaration that takes most of the file, when that says more than its name; else itself. */
function opened(language: Language, lines: readonly string[], mask: Mask, whole: Found, depth: number): Found[] {
  if (whole.inside === undefined || depth === DEEPEST || (whole.to - whole.from + 1) * 2 <= lines.length) return [whole]
  const own = edgeOf(lines[whole.from]!)
  const edges = lines.slice(whole.from + 1, whole.to + 1).flatMap((line, at) => (line.trim() === '' || mask[whole.from + 1 + at] !== undefined || edgeOf(line) <= own ? [] : [edgeOf(line)]))
  if (edges.length === 0) return [whole]
  const declared = whole.inside === 'members' ? (line: string) => language.declared(line) ?? member(line) : language.declared
  const inside = declarationsOf(language, declared, lines, mask, whole.from + 1, whole.to, Math.min(...edges)).map((each) => ({ ...each, name: `${whole.name}.${each.name}` }))
  const deeper = inside.flatMap((each) => opened(language, lines, mask, each, depth + 1))
  // A long table of short records, or one method alone, tells nothing: the name of the whole does.
  const worth = Math.max(1, (whole.to - whole.from) * WORTH)
  return deeper.filter((each) => each.to - each.from >= worth).length < 2 ? [whole] : deeper
}

/**
 * The declarations of a code file with their lines, the longest first; a class or a namespace that takes most of the file
 * gives its members instead. `null` — a language Even Keel cannot split, or nothing found.
 */
export function codePieces(path: string, text: string): FilePiece[] | null {
  const language = LANGUAGES[path.slice(path.lastIndexOf('.') + 1).toLowerCase()]
  if (language === undefined) return null
  const lines = linesOf(text)
  const mask = language.masked === undefined ? [] : maskOf(lines, language.masked === 'texts')
  const found = declarationsOf(language, language.declared, lines, mask, 0, lines.length - 1, 0).flatMap((each) => opened(language, lines, mask, each, 0))
  return found.length === 0 ? null : found.map((each) => pieceOf(each.name, lines, each.from, each.to)).sort(bySize('lines'))
}
