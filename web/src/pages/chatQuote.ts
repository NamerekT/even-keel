import { noteParts, type PageNote } from '../../../src/sessions/page-note.js'
import { chatQuoteSource, type FileQuote, type QuoteSource } from '../../../src/sessions/quote-note.js'

/**
 * "Reply" on text selected in the chat's feed (BTN-2028): the selection becomes a plain Markdown quote in the message
 * field, at its caret, with a line for the answer under it, so one message answers several points.
 */

/** The selected text as it is quoted, word for word, without the blanks around it and doubled blank lines; `null` — nothing but blanks. */
export function quoteText(selected: string): string | null {
  const lines = selected
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/\s+$/, ''))
  while (lines.length > 0 && lines[0] === '') lines.shift()
  while (lines.length > 0 && lines.at(-1) === '') lines.pop()
  if (lines.length === 0) return null
  lines[0] = lines[0]!.trimStart()
  return lines.filter((line, index) => line !== '' || lines[index - 1] !== '').join('\n')
}

/** The selected text as a Markdown quote: `> ` before each line, a bare `>` for a blank one; `null` — nothing but blanks. */
export function quoteBlock(selected: string): string | null {
  const text = quoteText(selected)
  return text === null ? null : text.split('\n').map((line) => (line === '' ? '>' : `> ${line}`)).join('\n')
}

/**
 * The field's text with `quote` put at `caret`: the line is cut there, what was before stays above, then the quote, a
 * blank line and the answer's line with the caret, a blank line and what was after. A blank line already standing is
 * not doubled, and the very start of the text gets none above the quote.
 */
export function withQuote(text: string, caret: number, quote: string): { text: string; caret: number } {
  let before = text.slice(0, caret)
  let after = text.slice(caret)
  const lineHead = before.slice(before.lastIndexOf('\n') + 1)
  if (lineHead.trim() !== '') after = after.replace(/^[ \t]+/, '')
  before = before.replace(/[ \t]+$/, '')
  const top = before.trim() === '' ? before : before.endsWith('\n\n') ? before : before.endsWith('\n') ? `${before}\n` : `${before}\n\n`
  const head = `${top}${quote}\n\n`
  const below = after.match(/^\n*/)![0].length
  const glue = after.trim() === '' ? '' : '\n'.repeat(Math.max(0, 2 - below))
  return { text: `${head}${glue}${after}`, caret: head.length }
}

/** A part of a sent message as its bubble draws it: a quote without its `>` marks, or the words between quotes. */
export interface QuotePart {
  quote: boolean
  text: string
  /** Whose words of the chat the quote holds, when the page wrote that over it (BTN-2385). */
  source?: QuoteSource
}

const QUOTED = /^ {0,3}>/

/** A message cut at its quotes: runs of lines starting with `>`; the blank lines around a quote go with it. */
export function quoteParts(message: string): QuotePart[] {
  const parts: QuotePart[] = []
  const lines = message.split('\n')
  let source: QuoteSource | null = null
  for (const [index, line] of lines.entries()) {
    const quote = QUOTED.test(line)
    if (!quote && QUOTED.test(lines[index + 1] ?? '')) {
      source = chatQuoteSource(line)
      if (source !== null) continue
    }
    const text = quote ? line.replace(/^ {0,3}> ?/, '') : line
    const last = parts.at(-1)
    if (last !== undefined && last.quote === quote && source === null) last.text += `\n${text}`
    else parts.push({ quote, text, ...(source !== null && { source }) })
    source = null
  }
  return parts
    .map((part) => (part.quote ? part : { quote: false, text: part.text.replace(/^\n+|\n+$/g, '') }))
    .filter((part) => part.quote || part.text !== '')
}

export type MessagePart = QuotePart | { note: PageNote } | { file: FileQuote }

/** A sent message as its bubble draws it: the places of a page (BTN-2222), the quotes of files and of the chat, and the words between them. */
export function messageParts(message: string): MessagePart[] {
  return noteParts(message).flatMap((part): MessagePart[] => ('text' in part ? quoteParts(part.text) : [part]))
}
