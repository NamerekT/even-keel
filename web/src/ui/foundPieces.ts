export interface FoundPiece {
  text: string
  hit: boolean
}

/** The words of a query a list is filtered by, in lower case; none for a blank one. */
export const searchWords = (query: string): string[] => query.toLowerCase().split(/\s+/).filter((word) => word !== '')

/** Lower case with every letter in its place: one that grows ("İ") stays as it is. */
const lowered = (text: string): string => {
  const lower = text.toLowerCase()
  return lower.length === text.length ? lower : [...text].map((letter) => (letter.toLowerCase().length === letter.length ? letter.toLowerCase() : letter)).join('')
}

/** A text split at every place that holds one of the words (`searchWords`); places that touch or overlap are one piece. */
export function foundPieces(text: string, words: readonly string[]): FoundPiece[] {
  const lower = lowered(text)
  const places = words
    .flatMap((word) => {
      const found: { from: number; to: number }[] = []
      for (let at = lower.indexOf(word); at >= 0; at = lower.indexOf(word, at + word.length)) found.push({ from: at, to: at + word.length })
      return found
    })
    .sort((a, b) => a.from - b.from)
  const pieces: FoundPiece[] = []
  let end = 0
  for (const { from, to } of places) {
    const last = pieces.at(-1)
    if (last?.hit === true && from <= end) {
      if (to > end) last.text += text.slice(end, to)
    } else {
      if (from > end) pieces.push({ text: text.slice(end, from), hit: false })
      pieces.push({ text: text.slice(from, to), hit: true })
    }
    end = Math.max(end, to)
  }
  if (end < text.length || pieces.length === 0) pieces.push({ text: text.slice(end), hit: false })
  return pieces
}
