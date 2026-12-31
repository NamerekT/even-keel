import type { PageState } from '../../../src/browser/live.js'
import type { Wall } from '../../../src/browser/page-shape.js'
import { t } from '../i18n/index.js'
import { siteOf } from '../live/tabViews.js'
import { Band } from '../ui/blocks.js'
import { CloseIcon } from '../ui/icons.js'

/** The guide's page of the app on the docs site, which has no download of its own yet. */
const APP_PAGE = 'https://even-keel-site.boreray-balance.ts.net/docs/desktop/'
/** The sites whose line the person has closed: it does not come back to them while this page is open. */
const closed = new Set<string>()

/** What stands in the way of the page and is worth a line over it. A captcha shown as video is answered right there. */
export function wallShown(page: PageState | null, mirrored: boolean): Wall | null {
  if (page?.wall === undefined || closed.has(siteOf(page.url))) return null
  return page.wall === 'captcha' && !mirrored ? null : page.wall
}

/** Whether the app, which there is only for Windows, is of any use to this person: not in it already. */
export function offersApp(tabInApp: boolean): boolean {
  return !tabInApp && window.evenKeelApp === undefined && /Windows NT/.test(navigator.userAgent)
}

interface WallBandProps {
  wall: Wall
  url: string
  /** The address, where the person's own browser can open it. */
  address: string | null
  tabInApp: boolean
  onVideo: () => void
  onClosed: () => void
}

export function WallBand({ wall, url, address, tabInApp, onVideo, onClosed }: WallBandProps) {
  const words = t.session.chat.live
  const app = wall === 'blocked' && offersApp(tabInApp)
  const open = wall === 'blocked' && address !== null
  return (
    <Band
      tone="warn"
      className="live-tab__failed live-tab__wall"
      action={
        <>
          {wall === 'captcha' && (
            <button type="button" className="button button--small button--primary" onClick={onVideo}>
              {words.inexactVideo}
            </button>
          )}
          {app && (
            <a className="button button--small button--primary" href={APP_PAGE} target="_blank" rel="noreferrer">
              {words.wall.getApp}
            </a>
          )}
          {open && (
            <a className={`button button--small${app ? '' : ' button--primary'}`} href={address} target="_blank" rel="noreferrer">
              {words.wall.open}
            </a>
          )}
          <button
            type="button"
            className="icon-button"
            aria-label={t.common.close}
            onClick={() => {
              closed.add(siteOf(url))
              onClosed()
            }}
          >
            <CloseIcon />
          </button>
        </>
      }
    >
      <span role="status">{wall === 'captcha' ? words.wall.captcha : app ? words.wall.blockedApp : words.wall.blocked}</span>
    </Band>
  )
}
