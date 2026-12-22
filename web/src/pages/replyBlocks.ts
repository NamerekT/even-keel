import { quoteBlock } from './chatQuote.js'

/**
 * A reply to a selected piece of the chat, gathered over the message field on a computer until the person sends the
 * message (BTN-2218). `kind` leaves room for replies to other things than the feed's text.
 */
export interface ReplyBlock {
  id: string
  kind: 'text'
  /** The selected text without quote marks, word for word. */
  quote: string
  /** The answer; empty — the quote goes alone. */
  reply: string
  place?: ReplyPlace
}

/** Where in the feed the quote was selected: the time of its entry and the characters before it there, blanks not counted. */
export interface ReplyPlace {
  at: string
  start: number
}

/** `crypto.randomUUID` needs a secure page, and the page may be served over plain HTTP on a local network. */
export const newBlockId = (): string => Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) => byte.toString(16).padStart(2, '0')).join('')

/** The message as the session gets it: the field's text, then each block as a Markdown quote with its reply under it. */
export function messageText(text: string, blocks: readonly ReplyBlock[]): string {
  if (blocks.length === 0) return text
  return [text.trim(), ...blocks.flatMap((block) => [quoteBlock(block.quote) ?? '', block.reply.trim()])].filter(Boolean).join('\n\n')
}

/** The blocks of a stored draft; what is no whole block is left out. */
export function blocksOf(stored: unknown): ReplyBlock[] {
  if (!Array.isArray(stored)) return []
  return stored.flatMap((each: Partial<ReplyBlock> | null) => {
    if (typeof each?.id !== 'string' || each.kind !== 'text' || typeof each.quote !== 'string' || typeof each.reply !== 'string') return []
    const { id, kind, quote, reply, place } = each
    const known = typeof place?.at === 'string' && typeof place.start === 'number'
    return [{ id, kind, quote, reply, ...(known && { place }) }]
  })
}
