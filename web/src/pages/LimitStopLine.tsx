import { formatMoment } from '../format.js'
import { t } from '../i18n/index.js'
import { useNow } from '../layout/useNow.js'
import { StopIcon } from '../ui/icons.js'
import type { LimitStopMark } from './limitStops.js'

/** Why the feed breaks off: Even Keel stopped the session on a spent allowance, and what the task waits for or where it went on (EKR-246). */
export function LimitStopLine({ stop, onSession }: { stop: LimitStopMark; onSession: ((sessionId: string) => void) | undefined }) {
  const now = useNow(60_000)
  const { next, wait } = stop
  const texts = t.session.chat.limitStop
  return (
    <span className="transcript__stop" role="note">
      <StopIcon />
      <span className="transcript__stop-text">
        {texts.stopped}
        {wait !== null && ` ${wait.until === null ? texts.waitsUnknown : texts.waits(formatMoment(wait.until, now))}`}
        {next !== null && (
          <>
            {` ${texts.next} `}
            {onSession === undefined ? (
              next.slice(0, 8)
            ) : (
              <button type="button" className="link-button transcript__stop-link" onClick={() => onSession(next)}>
                {next.slice(0, 8)}
              </button>
            )}
          </>
        )}
      </span>
    </span>
  )
}
