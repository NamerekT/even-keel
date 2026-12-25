import { linesOf, nameOfPath, type FileQuote, type QuoteSource } from '../../../src/sessions/quote-note.js'
import { formatMoment } from '../format.js'
import { t } from '../i18n/index.js'
import { FileIcon } from '../ui/icons.js'

/** Whose words of the chat a quote holds, and when they were said (BTN-2385), as two facts. */
const factsOf = ({ by, at }: QuoteSource): string[] => [t.session.chat.selection.from[by], ...(at === null ? [] : [formatMoment(at, new Date())])]

/** The same as a line over a quote in a phone's message field. */
export const sourceLine = (source: QuoteSource): string => `${factsOf(source).join(', ')}:`

export function ChatSource({ source }: { source: QuoteSource }) {
  return (
    <span className="quote-from">
      {factsOf(source).map((fact) => (
        <span key={fact}>{fact}</span>
      ))}
    </span>
  )
}

/** The file a quote is from, and its lines there. */
export function FileSource({ quote }: { quote: Pick<FileQuote, 'path' | 'from' | 'to'> }) {
  return (
    <span className="quote-from" title={quote.path}>
      <FileIcon />
      <span className="quote-from__name">{nameOfPath(quote.path)}</span>
      <span className="quote-from__lines">:{linesOf(quote)}</span>
    </span>
  )
}
