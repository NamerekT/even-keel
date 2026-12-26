/**
 * What Even Keel does to the words a speech model wrote, before the page sees them (BTN-2565): the sounds of a pause go,
 * then the person's replacements. The same for an open phrase and a ready one, since the page tells a person's edit from
 * new words by their count. No `node:*` here: the page reads the type.
 */
export interface DictationText {
  /** The person's own words, besides the built-in ones (`words.ts`). */
  words: string[]
  /** What the model writes, and what to write instead. */
  fixes: [heard: string, write: string][]
  /** Take the sounds of a pause out. */
  fillers: boolean
}

export const DEFAULT_DICTATION_TEXT: DictationText = { words: [], fixes: [], fillers: true }

/** As many as one person writes by hand, many times over. */
const MAX_FIXES = 500

/** The replacements as the settings take them, trimmed; `null` — not pairs of words, or one heard twice. */
export function dictationFixesOf(value: unknown): DictationText['fixes'] | null {
  if (!Array.isArray(value) || value.length > MAX_FIXES) return null
  const fixes: DictationText['fixes'] = []
  const heard = new Set<string>()
  for (const pair of value) {
    if (!Array.isArray(pair) || pair.length !== 2 || pair.some((each) => typeof each !== 'string' || each.trim() === '')) return null
    const [from, to] = pair.map((each: string) => each.trim()) as [string, string]
    if (heard.has(phraseOf(from))) return null
    heard.add(phraseOf(from))
    fixes.push([from, to])
  }
  return fixes
}

/** Sounds alone: "ну" or "like" are the person's words. */
const FILLER = /^(?:э+(?:-э+)+|ээ+|э+м+|мм+|um+|uh+m*|äh+m*)$/iu
const UM = /^um+$/i
/** A word with the punctuation around it. */
const TOKEN = /^([^\p{L}\p{N}]*)(.*?)([^\p{L}\p{N}]*)$/su
const SENTENCE_END = /(?:^|[^.])[.?!]["»”)]*$/
/** Before one of these a comma is the sentence's own, not the filler's. */
const CLAUSE = /^(?:а|но|что|чтобы|как|если|когда|потому|который|которая|которое|которые|где|and|but|so|which|because|aber|dass|weil|wenn)$/iu

const capital = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1)

function withoutFillers(text: string, german: boolean): string {
  const kept: string[] = []
  let removed = false
  // The comma a filler stood behind: whether it stays depends on the next word.
  let comma = false
  let raise = false
  const tokens = text.split(/\s+/).filter((token) => token !== '')
  for (const [at, token] of tokens.entries()) {
    const [, , core = '', tail = ''] = TOKEN.exec(token)!
    const previous = kept.at(-1)
    // "um" is a word of German, and "мм" after a number is millimetres.
    const word = german && UM.test(core) && !(/^[,…]/.test(tail) && (previous === undefined || /[,.?!…]$/.test(previous)))
    const unit = /^мм$/i.test(core) && /\p{N}$/u.test(tokens[at - 1] ?? '')
    if (!FILLER.test(core) || word || unit) {
      let next = token
      if (comma && previous !== undefined && !CLAUSE.test(core)) kept[kept.length - 1] = previous.replace(/,$/, '')
      if (raise) next = capital(next)
      comma = raise = false
      kept.push(next)
      continue
    }
    removed = true
    const starts = previous === undefined || SENTENCE_END.test(previous)
    if (starts && core.charAt(0) !== core.charAt(0).toLowerCase()) raise = true
    if (SENTENCE_END.test(tail)) {
      if (previous !== undefined && !SENTENCE_END.test(previous)) kept[kept.length - 1] = previous.replace(/[,;:]$/, '') + tail
      comma = raise = false
    } else if (previous?.endsWith(',') && /^[,….]/.test(tail)) comma = true
  }
  if (!removed) return text
  // Nothing follows: the comma led to the filler alone.
  if (kept.length > 0) kept[kept.length - 1] = kept.at(-1)!.replace(/,$/, '')
  return kept.join(' ')
}

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** A phrase as two of them are compared: whatever its case and spaces. */
export const phraseOf = (text: string): string => text.trim().toLowerCase().split(/\s+/).join(' ')

/** Whole words and phrases, whatever their case, in one pass: what one fix writes is not another's to change. */
function fixed(text: string, fixes: DictationText['fixes']): string {
  const written = new Map(fixes.map(([heard, write]) => [phraseOf(heard), write]))
  written.delete('')
  if (written.size === 0) return text
  const any = [...written.keys()].sort((a, b) => b.length - a.length).map((phrase) => phrase.split(' ').map(escaped).join('\\s+'))
  const bound = '[\\p{L}\\p{M}\\p{N}_-]'
  return text.replace(new RegExp(`(?<!${bound})(?:${any.join('|')})(?!${bound})`, 'giu'), (found) => written.get(phraseOf(found)) ?? found)
}

export function cleanDictated(text: string, settings: DictationText, languages: readonly string[] = []): string {
  const german = languages.some((tag) => /^de\b/i.test(tag))
  return fixed(settings.fillers ? withoutFillers(text, german) : text, settings.fixes)
}
