import { say } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import { FixButton } from '../pages/FixButtons.js'
import { noticeFixOf } from '../pages/noticeFix.js'
import { Banner } from './Banner.js'

/**
 * The connection to the Postgres with the state is lost (BTN-2161): what changes now waits in memory, so it stays until
 * the connection is back, with no "Got it".
 */
export function DatabaseBanner() {
  const { state } = useLive()
  const lost = state?.databaseLost ?? null
  if (lost === null) return <Banner />
  const fix = noticeFixOf(lost)
  return (
    <Banner tone="error">
      <div className="banner__inner">
        <span>{say(lost)}</span>
        {fix !== null && (
          <span className="banner__actions">
            <FixButton project={null} fix={fix} className="button button--small" />
          </span>
        )}
      </div>
    </Banner>
  )
}
