/** The app's sign-ins by site: what its tabs have been at, and the way out of some of them (BTN-2704, `docs/browser/sign-ins.md`). */
import { join } from 'node:path'
import { app, type Cookie, type Session, type WebContents } from 'electron'
import { originsToClear, pickSites, SAVED_PROBE, SiteBook, siteName, type SignOut, type SiteRow } from '../../src/browser/site-book.js'
import { within } from '../../src/browser/wait.js'

/** A world of its own: the site's code changes nothing of what the probe asks. */
const PROBE_WORLD = 78
/** A page that does not answer in this time keeps what was known of it. */
const PROBE_MS = 1_000

export class SiteBooks {
  private readonly books = new Map<string, SiteBook>()

  private of(project: string): SiteBook {
    let book = this.books.get(project)
    if (book === undefined) this.books.set(project, (book = new SiteBook(join(app.getPath('userData'), 'site-books', `${project}.json`))))
    return book
  }

  /** Writes down where the page goes, and looks at what each address keeps. */
  watch(project: string, contents: WebContents): void {
    const book = this.of(project)
    contents.on('did-navigate', (_event, url) => book.opened(url))
    contents.on('did-frame-navigate', (_event, url, _code, _status, isMainFrame) => {
      if (!isMainFrame) book.framed(url)
    })
    contents.on('did-finish-load', () => void this.probe(book, contents))
    // A sign-in of a single-page site often ends with no load.
    contents.on('did-navigate-in-page', () => void this.probe(book, contents))
  }

  /** `open` — the pages of the project's tabs now. */
  async rows(project: string, site: Session, open: readonly WebContents[]): Promise<SiteRow[]> {
    const book = this.of(project)
    book.cookies((await site.cookies.get({})).map(({ domain }) => domain ?? ''))
    await Promise.all(open.map((contents) => this.probe(book, contents)))
    return book.rows(open.map((contents) => contents.getURL()))
  }

  /** Takes the cookies and the storage of some sites out of the project's store; the pages of those sites are away. */
  async signOut(project: string, site: Session, what: SignOut): Promise<void> {
    const book = this.of(project)
    const wanted = pickSites(what)
    const cookies = (await site.cookies.get({})).filter(({ domain }) => wanted(siteName(domain ?? '')))
    for (const cookie of cookies) await site.cookies.remove(cookieUrl(cookie), cookie.name)
    for (const origin of originsToClear(book, what, cookies.map(({ domain }) => domain ?? ''))) {
      // Not the cookies: with them Chromium takes those of a whole domain, a kept site's among them.
      await site.clearStorageData({ origin, storages: ['filesystem', 'indexdb', 'localstorage', 'serviceworkers', 'cachestorage'] })
    }
    // Electron forgets the sign-ins of HTTP all together or not at all.
    await site.clearAuthCache()
    await site.cookies.flushStore()
    book.cleared(wanted)
  }

  /** The whole store of the project was cleared. */
  emptied(project: string): void {
    this.of(project).cleared(() => true)
  }

  private async probe(book: SiteBook, contents: WebContents): Promise<void> {
    if (contents.isDestroyed()) return
    const url = contents.getURL()
    if (!/^https?:/.test(url)) return
    const saved = await within(contents.executeJavaScriptInIsolatedWorld(PROBE_WORLD, [{ code: SAVED_PROBE }]).catch(() => undefined), PROBE_MS)
    if (typeof saved === 'boolean' && !contents.isDestroyed() && contents.getURL() === url) book.saved(url, saved)
  }
}

const cookieUrl = ({ secure, domain = '', path }: Cookie): string => {
  const host = domain.replace(/^\./, '')
  return `${secure ? 'https' : 'http'}://${host.includes(':') && !host.startsWith('[') ? `[${host}]` : host}${path ?? '/'}`
}
