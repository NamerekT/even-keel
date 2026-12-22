import type { ReactNode } from 'react'
import type { Notice } from '../../../src/notice/notice.js'
import { say } from '../i18n/index.js'
import { FoldPresence } from '../ui/Fold.js'
import './cardError.css'

/**
 * A refusal in the card or the backlog, unfolding where it stands and folding away with the next try (BTN-2233). Shut,
 * it takes back the gap of the column it stands in: `--error-gap` is that gap, by default the card's own columns'.
 * `children` is the refusal's fix, right after its text.
 */
export function CardError({ error, className = '', children }: { error: Notice | null; className?: string; children?: ReactNode }) {
  return (
    <FoldPresence className={`card-error ${className}`}>
      {error === null ? null : (
        <p className="notice notice--error" role="alert">
          {say(error)} {children}
        </p>
      )}
    </FoldPresence>
  )
}
