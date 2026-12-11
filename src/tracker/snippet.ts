/** How long the piece of a description the search bar shows is, ellipses aside (BTN-2096). */
export const SNIPPET_LENGTH = 80
/** How far before the match the piece starts: the match stands in its first third, not at its edge. */
const LEAD = 25

/** A description in Markdown as one line of plain text: link and image text kept, marks, headings and list markers gone. */
export function plainOf(markdown: string): string {
  return markdown
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^[ \t]*(?:#{1,6}[ \t]+|>[ \t]?|[-*+][ \t]+|\d+[.)][ \t]+)/gm, '')
    .replace(/\*\*|__|~~|`+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * The piece of `description` around the first place it holds `text`, ignoring case, cut at words with an ellipsis where
 * it is cut; the text's start where it does not hold `text` as typed (a tracker that searches words found it).
 */
export function snippetOf(description: string, text: string): string {
  const plain = plainOf(description)
  const needle = text.trim().toLocaleLowerCase()
  const found = needle === '' ? -1 : plain.toLocaleLowerCase().indexOf(needle)
  const at = Math.max(0, found)
  const ends = found < 0 ? 0 : at + needle.length
  let start = Math.max(0, at - LEAD)
  let end = Math.min(plain.length, start + SNIPPET_LENGTH)
  if (end === plain.length) start = Math.max(0, end - SNIPPET_LENGTH)
  if (start > 0) {
    const space = plain.indexOf(' ', start - 1)
    if (space >= 0 && space < at) start = space + 1
  }
  if (end < plain.length) {
    const space = plain.lastIndexOf(' ', end)
    if (space > ends) end = space
  }
  return `${start > 0 ? '…' : ''}${plain.slice(start, end)}${end < plain.length ? '…' : ''}`
}
