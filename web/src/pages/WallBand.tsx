import type { PageState } from '../../../src/browser/live.js'
import type { Wall } from '../../../src/browser/page-shape.js'
import { t } from '../i18n/index.js'
import { siteOf } from '../live/tabViews.js'
import { Band } from '../ui/blocks.js'
import { CloseIcon } from '../ui/icons.js'
import { Tipped } from '../ui/Tipped.js'

/** The guide's page of the app on the docs site, which has no download of its own yet. */
const APP_PAGE = 'https://even-keel-site.boreray-balance.ts.net/docs/desktop/'
/** The sites whose line the person has closed: it does not come back to them while this page is open. */
const closed = new Set<string>()

/**
 * What stands in the way of the page and is worth a line over it. A captcha of a tab in the app is answered in its
 * picture; the browser of a session's machine may not be believed however it is shown.
 */
export function wallShown(page: PageState | null, mirrored: boolean, tabInApp: boolean): Wall | null {
  if (page?.wall === undefined || closed.has(siteOf(page.url))) return null
  return page.wall === 'captcha' && tabInApp && !mirrored ? null : page.wall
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
  /** Moves the tab into the app the person sits in. */
  onHere?: () => void
  /** Shows the mirrored page as video. */
  onVideo?: () => void
  onClosed: () => void
}

export function WallBand({ wall, url, address, tabInApp, onHere, onVideo, onClosed }: WallBandProps) {
  const words = t.session.chat.live
  const app = offersApp(tabInApp)
  /** A way out that may well work goes first, before the video and the own browser. */
  const led = onHere !== undefined || app
  const open = address !== null && (
    <a className={`button button--small${led ? '' : ' button--primary'}`} href={address} target="_blank" rel="noreferrer">
      {words.wall.open}
    </a>
  )
  const captcha = tabInApp ? words.wall.captcha : app ? words.wall.captchaApp : words.wall.captchaMachine
  const blocked = app ? words.wall.blockedApp : words.wall.blocked
  return (
    <Band
      tone="warn"
      className="live-tab__failed live-tab__wall"
      action={
        <>
          {onHere !== undefined && (
            <Tipped inline tip={words.hereTip}>
              <button type="button" className="button button--small button--primary" onClick={onHere}>
                {words.here}
              </button>
            </Tipped>
          )}
          {app && (
            <a className="button button--small button--primary" href={APP_PAGE} target="_blank" rel="noreferrer">
              {words.wall.getApp}
            </a>
          )}
          {!led && open}
          {wall === 'captcha' && onVideo !== undefined && (
            <button type="button" className="button button--small" onClick={onVideo}>
              {words.inexactVideo}
            </button>
          )}
          <span className="live-tab__wall-end">
            {led && open}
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
          </span>
        </>
      }
    >
      <span role="status">{wall === 'captcha' ? captcha : blocked}</span>
    </Band>
  )
}
