/** The sign-ins of the sites in a project's browser on a machine (BTN-2704, `docs/browser/sign-ins.md`). */
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import type { BrowserContext, Page } from 'playwright-core'
import { PROJECT } from './host-helpers.js'
import type { BrowsersDeps, Running } from './host-types.js'
import { originsToClear, pickSites, SAVED_PROBE, SiteBook, siteName, type SignOut, type SiteRow } from './site-book.js'
import { within } from './wait.js'

const SITES_FILE = 'sites.json'

/** A page that does not answer in this time keeps what was known of it. */
const PROBE_MS = 1_000

/** A site that answers no sooner is left to load after the sign-out has answered. */
const RELOAD_MS = 5_000

/** What of `Browsers` the sign-ins need. */
export interface SitesHost {
  deps: BrowsersDeps
  now(): number
  profileOf(project: string): string
  /** The project's browser, if one runs. */
  known(project: string): Promise<Running | undefined>
  browserOf(project: string): Promise<Running>
  /** Closes the project's browser, then runs `after`. */
  end(project: string, after: () => void): Promise<void>
  /** The browser was used just now, and what it keeps is to be written. */
  used(project: string, browser: Running): Promise<void>
}

const tabPages = (browser: Running): Page[] => [...browser.tabs.values()].flatMap((tabs) => [...tabs.values()].map((tab) => tab.page))

export class SiteSignIns {
  /** By project: the sites its tabs have been at. */
  private readonly books = new Map<string, SiteBook>()

  constructor(private readonly host: SitesHost) {}

  /** The addresses the page goes to are written down, and what each keeps is looked at once it has loaded. */
  watch(project: string, page: Page): void {
    const book = this.of(project)
    page.on('framenavigated', (frame) => (frame === page.mainFrame() ? book.opened(frame.url()) : book.framed(frame.url())))
    page.on('load', () => void probeSite(book, page))
  }

  /** A look at what the page's site keeps before the page goes. */
  async probe(project: string, page: Page): Promise<void> {
    if (this.host.deps.context === undefined) await probeSite(this.of(project), page)
  }

  /** What the sites keep now, for the list shown with no browser. */
  async look(project: string, browser: Running): Promise<void> {
    if (this.host.deps.context === undefined) await lookAtSites(this.of(project), browser.context, tabPages(browser)).catch(() => {})
  }

  /** The sites of the project's browser here that keep something; starts no browser. */
  async sites(project: string): Promise<SiteRow[]> {
    if (!PROJECT.test(project)) return []
    const browser = await this.host.known(project)
    const pages = browser === undefined ? [] : tabPages(browser)
    if (browser !== undefined) await lookAtSites(this.of(project), browser.context, pages).catch(() => {})
    return this.of(project).rows(pages.map((page) => page.url()))
  }

  /**
   * Signs the project's browser here out of the sites. Every site, with no tab open, deletes the profile whole: that
   * also takes what was saved by a site no tab is known to have been at.
   */
  async signOut(project: string, what: SignOut): Promise<void> {
    if (!PROJECT.test(project)) return
    const running = await this.host.known(project)
    if ('keep' in what && what.keep.length === 0 && (running === undefined || tabPages(running).length === 0)) {
      const profile = this.host.profileOf(project)
      await this.host.end(project, () => rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }))
      this.books.delete(project)
    } else {
      const browser = await this.host.browserOf(project)
      await signOutIn(browser, this.of(project), what)
      await this.host.used(project, browser)
    }
    this.host.deps.log(`browser: ${project}: signed out of ${'sites' in what ? what.sites.join(', ') : `every site but ${what.keep.length}`}`)
  }

  private of(project: string): SiteBook {
    let book = this.books.get(project)
    if (book === undefined) this.books.set(project, (book = new SiteBook(join(this.host.profileOf(project), SITES_FILE), () => this.host.now())))
    return book
  }
}

async function probeSite(book: SiteBook, page: Page): Promise<void> {
  const url = page.url()
  if (!/^https?:/.test(url)) return
  const saved = await within(page.evaluate(SAVED_PROBE).catch(() => undefined), PROBE_MS)
  if (typeof saved === 'boolean' && page.url() === url) book.saved(url, saved)
}

/** Cookies and page storage as they are now. */
async function lookAtSites(book: SiteBook, context: BrowserContext, pages: readonly Page[]): Promise<void> {
  book.cookies((await context.cookies()).map(({ domain }) => domain))
  await Promise.all(pages.map((page) => probeSite(book, page)))
}

/**
 * Signs the sites out of a running browser: their cookies and everything their origins keep. A tab that shows one is
 * blank meanwhile, so that its page writes nothing back, and loads its address again.
 */
async function signOutIn(browser: Running, book: SiteBook, what: SignOut): Promise<void> {
  const wanted = pickSites(what)
  const { context } = browser
  const back = tabPages(browser)
    .map((page) => ({ page, url: page.url() }))
    .filter(({ url }) => /^https?:/.test(url) && wanted(siteName(new URL(url).hostname)))
  await Promise.all(back.map(({ page }) => page.goto('about:blank').catch(() => {})))
  const domains = [...new Set((await context.cookies()).map(({ domain }) => domain))].filter((domain) => wanted(siteName(domain)))
  for (const domain of domains) await context.clearCookies({ domain })
  const origins = originsToClear(book, what, domains)
  const anchor = browser.anchor ?? (await context.newPage())
  const cdp = await context.newCDPSession(anchor)
  try {
    for (const origin of origins) await cdp.send('Storage.clearDataForOrigin', { origin, storageTypes: 'all' })
  } finally {
    await cdp.detach().catch(() => {})
    if (anchor !== browser.anchor) await anchor.close().catch(() => {})
  }
  book.cleared(wanted)
  // Waited for: a load still on its way aborts the next address the tab is given.
  await Promise.all(back.map(({ page, url }) => within(page.goto(url, { waitUntil: 'commit' }).catch(() => {}), RELOAD_MS)))
}
