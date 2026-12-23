import { foundPieces } from './foundPieces.js'
import './foundText.css'

/** A text with every piece a list's search found in it on a light fill; `words` — `searchWords` of the query. */
export function FoundText({ text, words }: { text: string; words: readonly string[] }) {
  if (words.length === 0) return text
  return foundPieces(text, words).map((piece, at) => (piece.hit ? <mark key={at} className="found-text">{piece.text}</mark> : piece.text))
}
