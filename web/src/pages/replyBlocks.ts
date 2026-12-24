import { anchorOf, type TabPlace } from '../../../src/browser/place.js'
import { pageNote, PERSONS_TAB } from '../../../src/sessions/page-note.js'
import { isAppTab } from './chatTabs.js'
import { quoteBlock } from './chatQuote.js'

interface Block {
  id: string
  /** What is answered, as the block's window shows it: the selected text without quote marks, or the place in words. */
  quote: string
  /** The answer; empty — the quote or the place goes alone. */
  reply: string
}

/** A reply to a selected piece of the chat. */
export interface TextBlock extends Block {
  kind: 'text'
  place?: ReplyPlace
}

/** A remark to a place of a page in the browser beside the chat (BTN-2222). */
export interface PlaceBlock extends Block {
  kind: 'place'
  /** The tab as the browser tools name it, and as the person sees it. */
  tab: { ref: string; title: string }
  on: TabPlace
  /** The picture of the place; a file, so only IndexedDB keeps it. */
  shot?: File
}

/** What is gathered over the message field on a computer until the person sends the message (BTN-2218). */
export type ReplyBlock = TextBlock | PlaceBlock

/** Where in the feed the quote was selected: the time of its entry and the characters before it there, blanks not counted. */
export interface ReplyPlace {
  at: string
  start: number
}

/** `crypto.randomUUID` needs a secure page, and the page may be served over plain HTTP on a local network. */
export const newBlockId = (): string => Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) => byte.toString(16).padStart(2, '0')).join('')

export const isPlace = (block: ReplyBlock): block is PlaceBlock => block.kind === 'place'

/** The number of each place, the same on its block, its mark on the page and in the message. */
export function numbersOf(blocks: readonly ReplyBlock[]): Map<string, number> {
  return new Map(blocks.filter(isPlace).map(({ id }, index) => [id, index + 1]))
}

export const shotName = (id: string): string => `page-${id}.jpg`

/** The pictures of the places, in the order of the blocks: they go with the message's files. */
export const shotsOf = (blocks: readonly ReplyBlock[]): File[] => blocks.flatMap((block) => (isPlace(block) && block.shot !== undefined ? [block.shot] : []))

export const withoutShots = (blocks: readonly ReplyBlock[]): ReplyBlock[] =>
  blocks.map((block) => {
    if (!isPlace(block)) return block
    const { shot, ...rest } = block
    return rest
  })

/** The blocks with their pictures found among `files` by name, and the files that are nobody's picture. */
export function withShots(blocks: readonly ReplyBlock[], files: readonly File[]): { blocks: ReplyBlock[]; rest: File[] } {
  const rest = [...files]
  const whole = blocks.map((block) => {
    const at = isPlace(block) ? rest.findIndex(({ name }) => name === shotName(block.id)) : -1
    return at < 0 ? block : { ...(block as PlaceBlock), shot: rest.splice(at, 1)[0]! }
  })
  return { blocks: whole, rest }
}

/** The message as the session gets it: the field's text, then each block as a quote or a page's place with its reply under it. */
export function messageText(text: string, blocks: readonly ReplyBlock[]): string {
  if (blocks.length === 0) return text
  const numbers = numbersOf(blocks)
  const head = (block: ReplyBlock) =>
    isPlace(block)
      ? pageNote(numbers.get(block.id)!, { tab: isAppTab(block.tab.ref) ? PERSONS_TAB : block.tab.ref, place: block.on, shot: block.shot === undefined ? null : shotName(block.id) })
      : quoteBlock(block.quote) ?? ''
  return [text.trim(), ...blocks.flatMap((block) => [head(block), block.reply.trim()])].filter(Boolean).join('\n\n')
}

/** The blocks of a stored draft; what is no whole block is left out. */
export function blocksOf(stored: unknown): ReplyBlock[] {
  if (!Array.isArray(stored)) return []
  return stored.flatMap((each: (Partial<Omit<TextBlock, 'kind'>> & Partial<Omit<PlaceBlock, 'kind'>> & { kind?: string }) | null): ReplyBlock[] => {
    if (typeof each?.id !== 'string' || typeof each.quote !== 'string' || typeof each.reply !== 'string') return []
    const { id, quote, reply, place, tab, on, shot } = each
    if (each.kind === 'text') {
      const known = typeof place?.at === 'string' && typeof place.start === 'number'
      return [{ id, kind: 'text', quote, reply, ...(known && { place }) }]
    }
    if (each.kind !== 'place' || typeof tab?.ref !== 'string' || typeof tab.title !== 'string' || !isTabPlace(on)) return []
    return [{ id, kind: 'place', quote, reply, tab, on, ...(shot instanceof File && { shot }) }]
  })
}

const isTabPlace = (on: Partial<TabPlace> | undefined): on is TabPlace =>
  anchorOf(on?.anchor) !== undefined && typeof on?.url === 'string' && typeof on.text === 'string' && Array.isArray(on.items) && on.box !== undefined && on.page !== undefined && on.scroll !== undefined
