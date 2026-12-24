import type { CDPSession, Page } from 'playwright-core'
import { parsed } from './sites.js'
import { within } from './wait.js'

const READ_MS = 5_000

type Cookie = Awaited<ReturnType<ReturnType<Page['context']>['cookies']>>[number]

/**
 * A tab given up to the desktop app (BTN-2365, `docs/browser/app.md`, "Open here"): where it stands and the sign-in of its
 * own site. The values go into no log and into no answer to an agent.
 */
export interface LeftTab {
  /** Empty — the tab had no page of the web. */
  url: string
  /** Those the address itself is sent, and no other site's. */
  cookies: Cookie[]
  /** The local storage of the address's origin. */
  storage: Record<string, string>
}

export async function leftOf(page: Page): Promise<LeftTab> {
  const url = page.url()
  if (!/^https?:$/.test(parsed(url)?.protocol ?? '')) return { url: '', cookies: [], storage: {} }
  const cookies = await page.context().cookies(url).catch(() => [])
  // A page that is stuck or closes its storage has none to give.
  const storage = await within(page.evaluate(() => ({ ...localStorage })).catch(() => ({})), READ_MS)
  return { url, cookies, storage: storage ?? {} }
}

/** Puts the sign-in where the site has none of its own, before its page opens; what it returns ends that. */
export async function bringIn(page: Page, { url, cookies, storage }: LeftTab): Promise<() => void> {
  if (url === '') return () => {}
  const session: CDPSession = await page.context().newCDPSession(page)
  const end = () => void session.detach().catch(() => {})
  try {
    const { cookies: own } = await session.send('Network.getCookies', { urls: [url] })
    if (own.length > 0) return end
    if (cookies.length > 0) {
      await session.send('Network.setCookies', {
        cookies: cookies.map(({ name, value, domain, path, expires, httpOnly, secure, sameSite }) => ({ name, value, domain, path, httpOnly, secure, sameSite, ...(expires >= 0 && { expires }) })),
      })
    }
    if (Object.keys(storage).length > 0) {
      // Gone with the session, so that a later sign-out is not undone by the next page.
      await session.send('Page.enable')
      await session.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${fill.toString()})(${JSON.stringify(new URL(url).origin)}, ${JSON.stringify(storage)})` })
    }
  } catch {
    // The site asks to sign in, as it does for one bound to a device.
  }
  return end
}

function fill(origin: string, storage: Record<string, string>): void {
  try {
    if (location.origin !== origin || localStorage.length > 0) return
    for (const [name, value] of Object.entries(storage)) localStorage.setItem(name, value)
  } catch {
    // A page with no storage.
  }
}
