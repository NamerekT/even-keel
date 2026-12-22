import type { Notice } from '../../../src/notice/notice.js'
import { say, t } from '../i18n/index.js'
import { Band } from '../ui/blocks.js'

/** A read of the session that failed, and Retry: what the page already shows stays under it (EKR-237). */
export function ReadFailure({ error, onRetry }: { error: Notice; onRetry: () => void }) {
  return (
    <Band
      tone="error"
      className="read-failure"
      action={
        <button type="button" className="button" onClick={onRetry}>
          {t.common.retry}
        </button>
      }
    >
      <span role="alert">{say(error)}</span>
    </Band>
  )
}
