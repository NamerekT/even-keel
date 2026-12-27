import { Fragment } from 'react'
import type { EvenKeelState } from '../../../src/state.js'
import { useLive } from '../live/context.js'
import { FixButton } from '../pages/FixButtons.js'
import { FoldList } from '../ui/Fold.js'
import { Tipped } from '../ui/Tipped.js'
import { usageGroups, usageNotices, type AccountUsageNotice, type UsageGroup } from './usageNotices.js'
import { kindShown, noticeId, notDismissed, NoticeButtons } from './NoticeButtons.js'

/**
 * Accounts whose limits are unread: one banner for the accounts alike, each named with its own detail. "Got it"
 * hides an account until its notice changes, on every device; "Don't show again" turns the warnings off (BTN-759).
 * A group that goes keeps its place until its fold has closed: a `Banner` unmounted with it would drop the page at once.
 */
export function UsageBanner() {
  const { state } = useLive()
  const items = usageGroups(usageShown(state)).map((group) => ({ key: `${group.tone} ${group.reason}`, children: <UsageGroupBanner group={group} /> }))
  return <FoldList items={items} itemClassName="banner-slot" />
}

function usageShown(state: EvenKeelState | null): AccountUsageNotice[] {
  if (state === null) return []
  const kind = kindShown(state, 'usage.unread')
  return usageNotices(state.account).filter((notice) => (kind || notice.tone === 'error') && notDismissed(state, markOf(notice), notice.key))
}

function UsageGroupBanner({ group }: { group: UsageGroup }) {
  const first = group.notices.find((each) => each.signIn !== undefined)?.signIn
  return (
    <div className={`banner banner--${group.tone}`} role="alert">
      <div className="banner__inner">
        <span>
          {group.notices.map((notice, index) => (
            <Fragment key={notice.account}>
              {index > 0 && ', '}
              <Tipped inline focusable tip={notice.detail}>
                {notice.name}
              </Tipped>
            </Fragment>
          ))}
          {`: ${group.reason}`}
        </span>
        <span className="banner__actions">
          {/* One button names one account: of several the person picks on the accounts page. */}
          {first !== undefined && <FixButton project={null} fix={group.notices.length === 1 ? { to: 'signIn', ...first } : { to: 'accounts' }} className="button button--small" />}
          <NoticeButtons
            stamps={Object.fromEntries(group.notices.map((notice) => [markOf(notice), notice.key]))}
            kind={group.tone === 'error' ? undefined : 'usage.unread'}
            small={first !== undefined}
          />
        </span>
      </div>
    </div>
  )
}

const markOf = (notice: AccountUsageNotice): string => noticeId(`usage:${notice.account}`)
