import type { BrowserContext, Page } from 'playwright-core'
import type { Running } from './host-types.js'
import { pickSites, SAVED_PROBE, siteName, type SignOut, type SiteBook } from './site-book.js'
import { within } from './wait.js'

export const SITES_FILE = 'sites.json'

/** A page that does not answer in this time keeps what was known of it. */
const PROBE_MS = 1_000

export const tabPages = (browser: Running): Page[] => [...browser.tabs.values()].flatMap((tabs) => [...tabs.values()].map((tab) => tab.page))

/** The addresses the page goes to are written down, and what each keeps is looked at once it has loaded. */
export function watchSites(book: SiteBook, page: Page): void {
  page.on('framenavigated', (frame) => (frame === page.mainFrame() ? book.opened(frame.url()) : book.framed(frame.url())))
  page.on('load', () => void probeSite(book, page))
}

export async function probeSite(book: SiteBook, page: Page): Promise<void> {
  const url = page.url()
  if (!/^https?:/.test(url)) return
  const saved = await within(page.evaluate(SAVED_PROBE).catch(() => undefined), PROBE_MS)
  if (typeof saved === 'boolean' && page.url() === url) book.saved(url, saved)
}

/** Cookies and page storage as they are now, for the list shown with no browser. */
export async function lookAtSites(book: SiteBook, context: BrowserContext, pages: readonly Page[]): Promise<void> {
  book.cookies((await context.cookies()).map(({ domain }) => domain))
  await Promise.all(pages.map((page) => probeSite(book, page)))
}

/**
 * Signs the sites out of a running browser: their cookies and everything their origins keep. A tab that shows one is
 * blank meanwhile, so that its page writes nothing back, and loads its address again.
 */
export async function signOutIn(browser: Running, book: SiteBook, what: SignOut): Promise<void> {
  const wanted = pickSites(what)
  const { context } = browser
  const back = tabPages(browser)
    .map((page) => ({ page, url: page.url() }))
    .filter(({ url }) => /^https?:/.test(url) && wanted(siteName(new URL(url).hostname)))
  await Promise.all(back.map(({ page }) => page.goto('about:blank').catch(() => {})))
  const domains = [...new Set((await context.cookies()).map(({ domain }) => domain))].filter((domain) => wanted(siteName(domain)))
  for (const domain of domains) await context.clearCookies({ domain })
  // A page no tab opened may keep something too: what is known of the site, its own address and where a cookie was.
  const hosts = [...('sites' in what ? what.sites : []), ...domains.map((domain) => domain.replace(/^\./, ''))]
  const origins = new Set([...book.origins(wanted), ...hosts.flatMap((host) => [`https://${bracketed(host)}`, `http://${bracketed(host)}`])])
  const anchor = browser.anchor ?? (await context.newPage())
  const cdp = await context.newCDPSession(anchor)
  try {
    for (const origin of origins) await cdp.send('Storage.clearDataForOrigin', { origin, storageTypes: 'all' })
  } finally {
    await cdp.detach().catch(() => {})
    if (anchor !== browser.anchor) await anchor.close().catch(() => {})
  }
  book.cleared(wanted)
  for (const { page, url } of back) void page.goto(url).catch(() => {})
}

const bracketed = (host: string): string => (host.includes(':') ? `[${host}]` : host)
