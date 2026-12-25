import type { QuoteAuthor } from '../../../src/sessions/quote-note.js'
import type { ReplyPlace } from './replyBlocks.js'

/**
 * A quote's place in the chat's feed, kept so that it is found again after a reload, when no selection is left. Blanks
 * do not count: a selection's text has line breaks where the page has none.
 */

const BLANK = /\s/

/** Text nodes the reader can select: the feed's own words, such as times, are `user-select: none`. */
export function textsOf(root: Element): Text[] {
  const barred = new Map<Element, boolean>()
  const isBarred = (element: Element | null): boolean => {
    if (element === null || !root.contains(element)) return false
    const known = barred.get(element)
    if (known !== undefined) return known
    const style = getComputedStyle(element)
    const own = style.userSelect || style.getPropertyValue('-webkit-user-select')
    const answer = own === 'none' || isBarred(element.parentElement)
    barred.set(element, answer)
    return answer
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const nodes: Text[] = []
  while (walker.nextNode()) if (!isBarred(walker.currentNode.parentElement)) nodes.push(walker.currentNode as Text)
  return nodes
}

export const squeeze = (text: string) => text.replace(/\s+/g, '')

/** The place of a selection in its feed entry; `undefined` — it starts outside the entries. */
export function placeOf(range: Range, list: HTMLElement): ReplyPlace | undefined {
  const from = range.startContainer
  const entry = (from instanceof Element ? from : from.parentElement)?.closest<HTMLElement>('[data-at]') ?? null
  if (entry === null || !list.contains(entry)) return undefined
  let start = 0
  for (const node of textsOf(entry)) {
    if (node === from) {
      start += squeeze(node.data.slice(0, range.startOffset)).length
      break
    }
    if (range.comparePoint(node, 0) >= 0) break
    start += squeeze(node.data).length
  }
  return { at: entry.dataset.at!, start, by: authorOf(range, entry) }
}

/** Whose words the selection holds, from the entry it starts in to its end. */
function authorOf(range: Range, first: HTMLElement): QuoteAuthor {
  const authors = new Set<QuoteAuthor>()
  for (let entry: Element | null = first; entry !== null && range.intersectsNode(entry); entry = entry.nextElementSibling) {
    const part = range.cloneRange()
    if (entry !== first) part.setStart(entry, 0)
    // The end of a selection made by a triple click stands before the first letter of the next entry.
    if (part.toString().trim() === '') break
    const by = (entry as HTMLElement).dataset.by
    if (by === 'agent' || by === 'person') authors.add(by)
  }
  return authors.size > 1 ? 'both' : [...authors][0] ?? 'feed'
}

/** Where the characters `from`…`from + length` of the squeezed texts stand. */
export function rangeAt(nodes: Text[], from: number, length: number): Range {
  const range = document.createRange()
  let count = 0
  for (const node of nodes) {
    const size = squeeze(node.data).length
    if (count + size <= from) {
      count += size
      continue
    }
    for (let offset = 0; offset < node.data.length; offset += 1) {
      if (BLANK.test(node.data[offset]!)) continue
      if (count === from) range.setStart(node, offset)
      count += 1
      if (count === from + length) {
        range.setEnd(node, offset + 1)
        return range
      }
    }
  }
  return range
}

/**
 * The quote in the feed: in its entry, the match nearest to where it was selected. `anywhere` — with the entry gone or
 * changed, in the whole feed too, when it stands there exactly once.
 */
export function findQuote(list: HTMLElement, quote: string, place: ReplyPlace | undefined, anywhere: boolean): Range | null {
  const needle = squeeze(quote)
  if (needle === '') return null
  if (place !== undefined) {
    for (const entry of list.querySelectorAll(`[data-at="${CSS.escape(place.at)}"]`)) {
      const nodes = textsOf(entry)
      const own = nodes.reduce((sum, node) => sum + squeeze(node.data).length, 0)
      let size = own
      // A selection may run on into the next entries.
      for (let next = entry.nextElementSibling; next !== null && size < own + needle.length; next = next.nextElementSibling) {
        const more = textsOf(next)
        nodes.push(...more)
        size += more.reduce((sum, node) => sum + squeeze(node.data).length, 0)
      }
      const text = nodes.map((node) => squeeze(node.data)).join('')
      let best = -1
      for (let at = text.indexOf(needle); at >= 0 && at < own; at = text.indexOf(needle, at + 1))
        if (best < 0 || Math.abs(at - place.start) < Math.abs(best - place.start)) best = at
      if (best >= 0) return rangeAt(nodes, best, needle.length)
    }
  }
  if (!anywhere) return null
  const nodes = textsOf(list)
  const text = nodes.map((node) => squeeze(node.data)).join('')
  const at = text.indexOf(needle)
  return at < 0 || text.indexOf(needle, at + 1) >= 0 ? null : rangeAt(nodes, at, needle.length)
}
