import { noteParts, type PageNote } from '../../../src/sessions/page-note.js'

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
}

/** A message cut at its quotes: runs of lines starting with `>`; the blank lines around a quote go with it. */
export function quoteParts(message: string): QuotePart[] {
  const parts: QuotePart[] = []
  for (const line of message.split('\n')) {
    const quote = /^ {0,3}>/.test(line)
    const text = quote ? line.replace(/^ {0,3}> ?/, '') : line
    const last = parts.at(-1)
    if (last !== undefined && last.quote === quote) last.text += `\n${text}`
    else parts.push({ quote, text })
  }
  return parts
    .map((part) => (part.quote ? part : { quote: false, text: part.text.replace(/^\n+|\n+$/g, '') }))
    .filter((part) => part.quote || part.text !== '')
}

export type MessagePart = QuotePart | { note: PageNote }

/** A sent message as its bubble draws it: the places of a page (BTN-2222), the quotes and the words between them. */
export function messageParts(message: string): MessagePart[] {
  return noteParts(message).flatMap((part): MessagePart[] => ('note' in part ? [part] : quoteParts(part.text)))
}
