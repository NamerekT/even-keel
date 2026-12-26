import type { Notice } from '../../../src/notice/notice.js'
import { say, t } from '../i18n/index.js'
import './olderRow.css'

/**
 * The line at the top of a feed with segments still above it (BTN-1920): it holds its height while there are any, so
 * the word that one is being read, or that it failed, moves nothing.
 */
export function OlderRow({ loading, error, onRetry }: { loading: boolean; error: Notice | null; onRetry: () => void }) {
  return (
    <div className="older-row">
      {error !== null ? (
        <>
          <span role="alert" className="older-row__error">{say(error)}</span>
          <button type="button" className="button" onClick={onRetry}>
            {t.common.retry}
          </button>
        </>
      ) : (
        loading && <span role="status">{t.session.chat.older}</span>
      )}
    </div>
  )
}
