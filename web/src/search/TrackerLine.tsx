import type { Notice } from '../../../src/notice/notice.js'
import { say, t } from '../i18n/index.js'
import './trackerLine.css'

/** What the trackers are doing with a search: a spinner while the query waits, then why a tracker found nothing. */
export function TrackerLine({ remote }: { remote: { waiting: boolean; notices: readonly Notice[] } }) {
  if (remote.waiting) {
    return (
      <div className="search__wait" role="status">
        <span className="search__spinner" aria-hidden="true" />
        {t.search.searching}
      </div>
    )
  }
  return (
    <>
      {remote.notices.map((notice) => (
        <div key={JSON.stringify(notice)} className="search__notice" role="status">
          {say(notice)}
        </div>
      ))}
    </>
  )
}
