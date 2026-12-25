import { anchorOf, type TabPlace } from '../../../src/browser/place.js'
import { mediaNote, pageNote, PERSONS_TAB, type MediaPlace } from '../../../src/sessions/page-note.js'
import { guardWords } from '../../../src/sessions/own-words.js'
import { chatQuoteHead, fileNote, type QuoteAuthor } from '../../../src/sessions/quote-note.js'
import { isAppTab, isMedia, isTab, type ChatTab, type TabMedia } from './chatTabs.js'
import { quoteBlock } from './chatQuote.js'
import type { FileLook } from './feedFiles.js'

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

/** A remark to an area of a picture or a video beside the chat (BTN-2388). */
export interface MediaBlock extends Block {
  kind: 'media'
  /** The tab it was framed in, whole: a closed one opens again. */
  tab: { ref: string; title: string; media: TabMedia[] }
  on: MediaPlace
  /** The piece cut out of the picture, kept as that of a page's place. */
  shot?: File
}

/** A remark to a place beside the chat, with a number and a mark there. */
export type SpotBlock = PlaceBlock | MediaBlock

/** Where in a file its text was selected (BTN-2385). */
export interface FilePlace {
  /** The file's own `ref`, whichever tab shows it. */
  ref: string
  /** As the agent knows it; the bare name when the page does not know where the file lies. */
  path: string
  /** The lines, counted from 1; of a rendered markdown — those of the paragraphs the selection is in. */
  from: number
  to: number
  /** The characters before it in the look it was selected in, blanks not counted. */
  start: number
  look: FileLook
  /** The block's `quote` is only the start of what was selected. */
  cut?: boolean
}

/** A reply to text selected in a file beside the chat (BTN-2385). */
export interface FileBlock extends Block {
  kind: 'file'
  /** The tab it was selected in, whole: a closed one opens again. */
  tab: ChatTab
  on: FilePlace
}

/** A block whose place is in a tab beside the chat. */
export type BesideBlock = SpotBlock | FileBlock

/** What is gathered over the message field on a computer until the person sends the message (BTN-2218). */
export type ReplyBlock = TextBlock | BesideBlock

/** Where in the feed the quote was selected: the time of its entry and the characters before it there, blanks not counted. */
export interface ReplyPlace {
  at: string
  start: number
  /** Whose words they are (BTN-2385); a draft of an older page tells none. */
  by?: QuoteAuthor
}

/** `crypto.randomUUID` needs a secure page, and the page may be served over plain HTTP on a local network. */
export const newBlockId = (): string => Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) => byte.toString(16).padStart(2, '0')).join('')

export const isPlace = (block: ReplyBlock): block is SpotBlock => block.kind === 'place' || block.kind === 'media'
export const isBeside = (block: ReplyBlock): block is BesideBlock => block.kind !== 'text'

/** The number of each place, the same on its block, its mark beside the chat and in the message. */
export function numbersOf(blocks: readonly ReplyBlock[]): Map<string, number> {
  return new Map(blocks.filter(isPlace).map(({ id }, index) => [id, index + 1]))
}

export const shotName = (id: string): string => `page-${id}.jpg`
export const cropName = (id: string): string => `area-${id}.jpg`
const nameOf = ({ kind, id }: SpotBlock): string => (kind === 'media' ? cropName(id) : shotName(id))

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
    if (!isPlace(block)) return block
    const at = rest.findIndex(({ name }) => name === nameOf(block))
    return at < 0 ? block : { ...block, shot: rest.splice(at, 1)[0]! }
  })
  return { blocks: whole, rest }
}

/**
 * The message as the session gets it: the field's text, then each block as a quote or a place with its reply under it.
 * The person's words are guarded, so a place in the message is always one the page put there.
 */
export function messageText(text: string, blocks: readonly ReplyBlock[]): string {
  if (blocks.length === 0) return guardWords(text)
  const numbers = numbersOf(blocks)
  const head = (block: ReplyBlock) => {
    if (block.kind === 'text') return [...(block.place?.by === undefined ? [] : [chatQuoteHead({ by: block.place.by, at: block.place.at })]), quoteBlock(block.quote) ?? ''].join('\n')
    if (block.kind === 'file') return fileNote({ ...block.on, text: block.quote })
    const n = numbers.get(block.id)!
    const shot = block.shot === undefined ? null : nameOf(block)
    return block.kind === 'media' ? mediaNote(n, block.on, shot) : pageNote(n, { tab: isAppTab(block.tab.ref) ? PERSONS_TAB : block.tab.ref, place: block.on, shot })
  }
  return [guardWords(text.trim()), ...blocks.flatMap((block) => [head(block), guardWords(block.reply.trim())])].filter(Boolean).join('\n\n')
}

/** The blocks of a stored draft; what is no whole block is left out. */
export function blocksOf(stored: unknown): ReplyBlock[] {
  if (!Array.isArray(stored)) return []
  return stored.flatMap((each: StoredBlock | null): ReplyBlock[] => {
    if (typeof each?.id !== 'string' || typeof each.quote !== 'string' || typeof each.reply !== 'string') return []
    const { id, quote, reply, place, tab, on, shot } = each
    if (each.kind === 'text') {
      const known = typeof place?.at === 'string' && typeof place.start === 'number'
      return [{ id, kind: 'text', quote, reply, ...(known && { place }) }]
    }
    if (each.kind === 'file') return isTab(tab) && isFilePlace(on) ? [{ id, kind: 'file', quote, reply, tab, on }] : []
    if (typeof tab?.ref !== 'string' || typeof tab.title !== 'string') return []
    const { ref, title, media } = tab
    const picture = shot instanceof File && { shot }
    if (each.kind === 'place' && isTabPlace(on)) return [{ id, kind: 'place', quote, reply, tab: { ref, title }, on, ...picture }]
    if (each.kind === 'media' && isMediaPlace(on) && Array.isArray(media) && media.every(isMedia) && media.some((one) => one.ref === on.ref))
      return [{ id, kind: 'media', quote, reply, tab: { ref, title, media }, on, ...picture }]
    return []
  })
}

type StoredBlock = Partial<Omit<TextBlock, 'kind'>> & { kind?: string; tab?: Partial<MediaBlock['tab']>; on?: Partial<TabPlace> | Partial<MediaPlace> | Partial<FilePlace>; shot?: unknown }

const isFilePlace = (on: StoredBlock['on']): on is FilePlace => {
  const { ref, path, from, to, start, look } = (on ?? {}) as Partial<FilePlace>
  return typeof ref === 'string' && typeof path === 'string' && [from, to, start].every(Number.isInteger) && (look === 'preview' || look === 'source')
}

const isTabPlace = (on: StoredBlock['on']): on is TabPlace => {
  const place = on as Partial<TabPlace> | undefined
  return anchorOf(place?.anchor) !== undefined && typeof place?.url === 'string' && typeof place.text === 'string' && Array.isArray(place.items) && place.box !== undefined && place.page !== undefined && place.scroll !== undefined
}

const isMediaPlace = (on: StoredBlock['on']): on is MediaPlace => {
  const { kind, ref, name, size, box, at } = (on ?? {}) as Partial<MediaPlace>
  const sizes = [size?.width, size?.height, box?.x, box?.y, box?.width, box?.height]
  return (kind === 'image' || (kind === 'video' && Number.isFinite(at))) && typeof ref === 'string' && typeof name === 'string' && sizes.every(Number.isFinite)
}
