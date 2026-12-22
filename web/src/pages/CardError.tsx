import type { Notice } from '../../../src/notice/notice.js'
import { say } from '../i18n/index.js'
import { FoldPresence } from '../ui/Fold.js'

/**
 * A refusal in the card or the backlog, unfolding where it stands and folding away with the next try (BTN-2233). Shut,
 * it takes back the gap of the column it stands in: `--error-gap` is that gap, by default the card's own columns'.
 */
export function CardError({ error, className = '' }: { error: Notice | null; className?: string }) {
  return (
    <FoldPresence className={`card-error ${className}`}>
      {error === null ? null : (
        <p className="notice notice--error" role="alert">
          {say(error)}
        </p>
      )}
    </FoldPresence>
  )
}
