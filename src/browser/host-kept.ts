import { basename } from 'node:path'
import type { Page } from 'playwright-core'
import type { Hidden } from './hidden.js'
import type { KeptTab } from './kept-tabs.js'

/** What `Browsers` says and notes down of a tab that outlives its browser (BTN-2592). */

const WHY = 'Even Keel on this machine restarted or its browser crashed'

export const CUT_SHORT =
  'Even Keel on this machine is restarting and closed its browser in the middle of this call: what the call did is not known, and it was not repeated. The tab can be opened again once Even Keel is back: look at the page before you repeat a step'

export const closedUnder = (name: string, url: string): string =>
  `${WHY}, and tab ${name} closed with it: nothing of this call was done.${url === '' ? '' : ` It was at ${url}.`} Open it again with tab_open: the page loads anew, so its fields are empty and the refs you had point at nothing`

export const reopened = (name: string): string =>
  `${WHY}, and tab ${name} was opened again for the person: the page is loaded anew, so its fields are empty and the refs you had point at nothing. Nothing of this call was done: look at the page before you repeat a step`

/** A tab of `tab_list` that nobody has opened again yet. */
export const lostLine = ({ name, label, url }: KeptTab): string =>
  `${name}${label === undefined ? '' : ` (the person calls it ${JSON.stringify(label)})`}: ${url === '' ? 'an empty page' : url} (closed by a restart of Even Keel or a crash of its browser: tab_open opens it again)`

/** The name of the file an address of a session's file ends with. */
export const fileNameOf = (url: string): string => decodeURIComponent(basename(new URL(url).pathname))

/** Tells where the page is and goes: a page that did not load leaves the last address. */
export function followAddress(page: Page, hidden: Hidden, at: (url: string) => void): void {
  const tell = (url: string) => {
    if (url === 'about:blank') at('')
    // A kept secret that went into the address stays off the disk.
    else if (/^https?:/.test(url)) at(hidden.scrub(url) === url ? url : `${new URL(url).origin}/`)
  }
  tell(page.url())
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) tell(frame.url())
  })
}
