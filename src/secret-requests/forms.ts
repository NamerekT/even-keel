/**
 * The ways a secret's value can stand in a text (BTN-2686, `docs/sessions/secrets.md`, "What is masked"): as it is,
 * percent-encoded, as a JSON string writes it, and in base64. `ek-secret` and a session's browser both mask by it.
 */

/** A value of fewer bytes is not looked for in base64: what it leaves there is too short to tell from other text. */
export const BASE64_FROM = 6

interface Spelling {
  text: string
  /** Its hex digits may be of either case; `text` is in lower case then. */
  fold: boolean
}

export interface Form {
  mask: string
  /** The spellings of each character in turn: a writing takes one of every unit, so the ways may be mixed. */
  units: readonly (readonly Spelling[])[]
  /** Finds the places a writing can start at. */
  first: RegExp
  /** The length of the longest writing. */
  longest: number
  /** A part of a base64 run: the whole run it stands in is masked. */
  base64: boolean
  /** Only as a whole word. */
  whole: boolean
}

export interface Span {
  start: number
  end: number
  mask: string
  base64: boolean
}

const JSON_SHORT: Record<string, string> = { '"': '\\"', '\\': '\\\\', '/': '\\/', '\b': '\\b', '\f': '\\f', '\n': '\\n', '\r': '\\r', '\t': '\\t' }

const hex = (code: number, width: number) => code.toString(16).padStart(width, '0')

function spellingsOf(char: string, raw: (char: string) => string): Spelling[] {
  const exact = (text: string): Spelling => ({ text, fold: false })
  const folded = (text: string): Spelling => ({ text, fold: true })
  const short = JSON_SHORT[char]
  return [
    exact(raw(char)),
    folded([...Buffer.from(char, 'utf8')].map((byte) => `%${hex(byte, 2)}`).join('')),
    folded(char.split('').map((unit) => `\\u${hex(unit.charCodeAt(0), 4)}`).join('')),
    ...(char === ' ' ? [exact('+')] : []),
    ...(short === undefined ? [] : [exact(short)]),
  ]
}

function formOf(value: string, mask: string, raw: (char: string) => string, base64: boolean, whole: boolean): Form {
  const units = [...value].map((char) => spellingsOf(char, raw))
  const starts = new Set(units[0]!.map((spelling) => spelling.text[0]!))
  const first = new RegExp(`[${[...starts].map((char) => `\\u${hex(char.charCodeAt(0), 4)}`).join('')}]`, 'g')
  const longest = units.reduce((sum, unit) => sum + Math.max(...unit.map((spelling) => spelling.text.length)), 0)
  return { mask, units, first, longest, base64, whole }
}

/**
 * The parts of a base64 text that depend on the value's bytes alone, for each of the three places its first byte can
 * take in a group of three; in the usual and in the URL-safe alphabet.
 */
function base64Cores(value: string): string[] {
  const bytes = Buffer.from(value, 'utf8')
  if (bytes.length < BASE64_FROM) return []
  const cores = [0, 1, 2].flatMap((before) => {
    const core = Buffer.concat([Buffer.alloc(before), bytes]).toString('base64').slice(Math.ceil((before * 8) / 6), Math.floor(((before + bytes.length) * 8) / 6))
    return [core, core.replaceAll('+', '-').replaceAll('/', '_')]
  })
  return [...new Set(cores)]
}

/**
 * The forms of a value. `raw` writes a character as the searched text holds it (a text of bytes holds its UTF-8 ones);
 * `whole` — the value itself is found only as a whole word.
 */
export function formsOf(value: string, mask: string, { raw = (char: string) => char, whole = false } = {}): Form[] {
  if (value === '') return []
  return [formOf(value, mask, raw, false, whole), ...base64Cores(value).map((core) => formOf(core, mask, raw, true, false))]
}

/**
 * Reads a writing of the form at `at`: where the longest one ends (-1: none), and whether the text is over while one
 * could still go on.
 */
function readAt(text: string, at: number, form: Form): { ends: number[]; partial: boolean } {
  let ends = [at]
  let partial = false
  for (const unit of form.units) {
    const next: number[] = []
    for (const from of ends) {
      for (const { text: spelling, fold } of unit) {
        const to = from + spelling.length
        if (!fold ? text.startsWith(spelling, from) : text[from] === spelling[0] && text.slice(from, to).toLowerCase() === spelling) {
          if (!next.includes(to)) next.push(to)
        } else if (to > text.length) {
          const tail = text.slice(from)
          partial ||= spelling.startsWith(fold ? tail.toLowerCase() : tail)
        }
      }
    }
    if (next.length === 0) return { ends: next, partial }
    ends = next
  }
  return { ends, partial }
}

const WORD_BEFORE = /(?<![\p{L}\p{N}])/uy
const WORD_AFTER = /(?![\p{L}\p{N}])/uy

function holds(boundary: RegExp, text: string, at: number): boolean {
  boundary.lastIndex = at
  return boundary.test(text)
}

/** A character of a base64 run, the two that may come percent-encoded or with an escaped slash among them. */
const RUN_FORWARD = /(?:[A-Za-z0-9+/_-]|%2[bBfF]|\\\/)*/y
const PADDING = /(?:=|%3[dD]){0,2}/y
const RUN_CODES = new Set([...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/_-'].map((char) => char.charCodeAt(0)))
const RUN_ONLY = /^[A-Za-z0-9+/_-]*$/

/** Whether the text is nothing but characters of a base64 run. */
export const runsOn = (text: string): boolean => RUN_ONLY.test(text)

const lengthAt = (pattern: RegExp, text: string, at: number): number => {
  pattern.lastIndex = at
  return pattern.exec(text)?.[0].length ?? 0
}

/** Where the base64 run that reaches `end` starts; `end` itself when none does. */
function runBack(text: string, end: number): number {
  let start = end
  for (;;) {
    if (text[start - 3] === '%' && text[start - 2] === '2' && 'bBfF'.includes(text[start - 1]!)) start -= 3
    else if (text[start - 1] === '/' && text[start - 2] === '\\') start -= 2
    else if (start > 0 && RUN_CODES.has(text.charCodeAt(start - 1))) start -= 1
    else return start
  }
}

/** Where the base64 run that reaches `from` ends, its padding with it. */
export function runEnd(text: string, from: number): number {
  const end = from + lengthAt(RUN_FORWARD, text, from)
  return end + lengthAt(PADDING, text, end)
}

/** Where the base64 run the text ends with starts, its padding and a cut escape with it; the length when it ends with none. */
export function openRunStart(text: string): number {
  let end = text.length - (/(?:%[23]?|\\)$/.exec(text)?.[0].length ?? 0)
  for (let padding = 0; padding < 2; padding++) {
    const found = /(?:=|%3d)$/i.exec(text.slice(Math.max(0, end - 3), end))
    if (found === null) break
    end -= found[0].length
  }
  const start = runBack(text, end)
  return start === end ? text.length : start
}

/** Where the values stand in the text, in order, those that overlap as one. */
export function spansOf(text: string, forms: readonly Form[]): Span[] {
  const found: Span[] = []
  for (const form of forms) {
    const { first, mask, base64, whole } = form
    first.lastIndex = 0
    for (let at = first.exec(text); at !== null; at = first.exec(text)) {
      let start = at.index
      const ends = readAt(text, start, form).ends
      let end = Math.max(-1, ...(whole ? ends.filter((to) => holds(WORD_BEFORE, text, start) && holds(WORD_AFTER, text, to)) : ends))
      if (end < 0) continue
      if (base64) {
        start = runBack(text, start)
        end = runEnd(text, end)
      }
      found.push({ start, end, mask, base64 })
      first.lastIndex = end
    }
  }
  const spans: Span[] = []
  // The longest first at one place: a value inside a longer one leaves the longer one whole.
  for (const span of found.sort((a, b) => a.start - b.start || b.end - a.end)) {
    const last = spans.at(-1)
    if (last === undefined || span.start >= last.end) spans.push(span)
    else {
      last.end = Math.max(last.end, span.end)
      last.base64 ||= span.base64
    }
  }
  return spans
}

/** The first `end` characters of the text with every span before it replaced by its mask. */
export function replaced(text: string, spans: readonly Span[], end = text.length): string {
  let out = ''
  let from = 0
  for (const span of spans) {
    if (span.end > end) break
    out += text.slice(from, span.start) + span.mask
    from = span.end
  }
  return out + text.slice(from, end)
}

/** The first place from which the rest of the text could be the start of a writing; the length when there is none. */
export function partialStart(text: string, forms: readonly Form[]): number {
  let earliest = text.length
  for (const form of forms) {
    const { first } = form
    first.lastIndex = Math.max(0, text.length - form.longest + 1)
    for (let at = first.exec(text); at !== null && at.index < earliest; at = first.exec(text)) {
      if (readAt(text, at.index, form).partial) earliest = at.index
    }
  }
  return earliest
}
