import { say } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import { Banner } from './Banner.js'

/**
 * The connection to the Postgres with the state is lost (BTN-2161): what changes now waits in memory, so it stays until
 * the connection is back, with no "Got it".
 */
export function DatabaseBanner() {
  const { state } = useLive()
  const lost = state?.databaseLost ?? null
  if (lost === null) return <Banner />
  return (
    <Banner tone="error">
      <div className="banner__inner">
        <span>{say(lost)}</span>
      </div>
    </Banner>
  )
}
