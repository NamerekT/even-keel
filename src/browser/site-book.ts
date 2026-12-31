import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { isIP } from 'node:net'
import { dirname } from 'node:path'
import { getDomain } from 'tldts'
import { hostOf, parsed } from './sites.js'

/** A row of "Sites you are signed in to" (`docs/browser/sign-ins.md`). */
export interface SiteRow {
  /** The whole site: a registrable domain, `localhost` or an address. */
  site: string
  /** The hosts inside it that a tab has been at, each with its port where it is not the usual one. */
  addresses: string[]
  openedAt: number
  /** A tab shows it now. */
  open: boolean
}

/** What to sign out: the named sites, or every one but the kept. */
export type SignOut = { sites: readonly string[] } | { keep: readonly string[] }

export const pickSites = (what: SignOut): ((site: string) => boolean) =>
  'sites' in what ? (site) => what.sites.includes(site) : (site) => !what.keep.includes(site)

/**
 * The origins whose storage a sign-out clears: a page no tab opened may keep something too, so besides what `book` knows
 * of the sites there are the named sites' own addresses and the `domains` their cookies were at.
 */
export function originsToClear(book: SiteBook, what: SignOut, domains: readonly string[]): string[] {
  const hosts = [...('sites' in what ? what.sites : []), ...domains.map((domain) => domain.replace(/^\./, ''))]
  const own = hosts.flatMap((host) => [`https://${bracketed(host)}`, `http://${bracketed(host)}`])
  return [...new Set([...book.origins(pickSites(what)), ...own])]
}

const bracketed = (host: string): string => (host.includes(':') ? `[${host}]` : host)

/** Run in a page: whether its origin keeps anything besides cookies. */
export const SAVED_PROBE = `(async () => {
  try { if (localStorage.length > 0) return true } catch {}
  try { if ((await indexedDB.databases()).length > 0) return true } catch {}
  try { if ((await navigator.serviceWorker.getRegistrations()).length > 0) return true } catch {}
  try { if ((await caches.keys()).length > 0) return true } catch {}
  return false
})()`

/** A page of a session's file (`session-files.ts`), served on a host of its own: no site anybody signed in to. */
const FILE_HOST = /^[0-9a-f]{32}\.localhost$/
/** Past it the oldest of the frames' origins go: counters and ads bring new ones for ever. */
const MOST = 2_000

/** The site cookies are shared inside of, by the list of public suffixes; a host without one is a site of its own. */
export function siteName(host: string): string {
  const bare = host.replace(/^\./, '').replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase()
  if (bare === 'localhost' || bare.endsWith('.localhost')) return 'localhost'
  if (isIP(bare) !== 0) return bare
  return getDomain(bare, { allowPrivateDomains: true }) ?? bare
}

interface Origin {
  /** When a tab's top page was last there; 0 — only a frame has been. */
  at: number
  /** Its storage held something at the last look. */
  saved?: boolean
}

const webOrigin = (raw: string): URL | undefined => {
  const url = parsed(raw)
  return url === undefined || (url.protocol !== 'http:' && url.protocol !== 'https:') || FILE_HOST.test(hostOf(url)) ? undefined : url
}

const siteOfOrigin = (origin: string): string => siteName(hostOf(new URL(origin)))

/**
 * Which sites a project's tabs have been at and what of them is kept, on the disk so that the list is read with no
 * browser running. Whether anyone signed in there nothing can tell: only that the site saved something.
 */
export class SiteBook {
  private readonly seen = new Map<string, Origin>()
  /** The sites that had a cookie at the last look. */
  private withCookies = new Set<string>()

  constructor(private readonly file: string | undefined, private readonly now: () => number = Date.now) {
    if (file === undefined) return
    try {
      const kept = JSON.parse(readFileSync(file, 'utf8')) as { origins?: Record<string, Origin>; cookies?: string[] }
      for (const [origin, each] of Object.entries(kept.origins ?? {})) if (webOrigin(origin) !== undefined) this.seen.set(origin, each)
      this.withCookies = new Set(kept.cookies ?? [])
    } catch {
      // None yet, or unreadable: it fills again as the tabs are used.
    }
  }

  /** A tab's page is at `url`. */
  opened(url: string): void {
    const at = webOrigin(url)?.origin
    if (at === undefined) return
    this.seen.set(at, { ...this.seen.get(at), at: this.now() })
    this.write()
  }

  /** A frame inside a page is at `url`: what it saved is cleared with its site, which the frame does not list. */
  framed(url: string): void {
    const at = webOrigin(url)?.origin
    if (at === undefined || this.seen.has(at)) return
    this.seen.set(at, { at: 0 })
    if (this.seen.size > MOST) for (const [origin, each] of this.seen) if (each.at === 0 && this.seen.size > MOST) this.seen.delete(origin)
    this.write()
  }

  /** What `SAVED_PROBE` found in a page at `url`. */
  saved(url: string, saved: boolean): void {
    const at = webOrigin(url)?.origin
    const known = at === undefined ? undefined : this.seen.get(at)
    if (at === undefined || known === undefined || (known.saved ?? false) === saved) return
    this.seen.set(at, { ...known, saved })
    this.write()
  }

  /** The domains of every cookie the browser has now. */
  cookies(domains: readonly string[]): void {
    const sites = new Set(domains.map(siteName))
    if (sites.size === this.withCookies.size && [...sites].every((site) => this.withCookies.has(site))) return
    this.withCookies = sites
    this.write()
  }

  /** The sites a tab was at that keep something, those in a tab now first, then the latest; `open` — the addresses of the tabs now. */
  rows(open: readonly string[]): SiteRow[] {
    const shown = new Set(open.flatMap((url) => webOrigin(url)?.origin ?? []).map(siteOfOrigin))
    const sites = new Map<string, { addresses: Set<string>; openedAt: number; saved: boolean }>()
    for (const [origin, { at, saved }] of this.seen) {
      const site = siteOfOrigin(origin)
      const row = sites.get(site) ?? { addresses: new Set<string>(), openedAt: 0, saved: this.withCookies.has(site) }
      row.saved ||= saved === true
      row.openedAt = Math.max(row.openedAt, at)
      if (at > 0) row.addresses.add(new URL(origin).host)
      sites.set(site, row)
    }
    return [...sites]
      .filter(([, row]) => row.openedAt > 0 && row.saved)
      .map(([site, row]) => ({ site, addresses: [...row.addresses].sort(), openedAt: shown.has(site) ? this.now() : row.openedAt, open: shown.has(site) }))
      .sort((a, b) => Number(b.open) - Number(a.open) || b.openedAt - a.openedAt || a.site.localeCompare(b.site))
  }

  /** The origins of the sites `wanted` names. */
  origins(wanted: (site: string) => boolean): string[] {
    return [...this.seen.keys()].filter((origin) => wanted(siteOfOrigin(origin)))
  }

  /** Those sites are signed out: nothing of them is kept. */
  cleared(wanted: (site: string) => boolean): void {
    for (const origin of this.origins(wanted)) this.seen.delete(origin)
    this.withCookies = new Set([...this.withCookies].filter((site) => !wanted(site)))
    this.write()
  }

  private write(): void {
    if (this.file === undefined) return
    try {
      mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 })
      writeFileSync(this.file, JSON.stringify({ origins: Object.fromEntries(this.seen), cookies: [...this.withCookies].sort() }), { mode: 0o600 })
    } catch {
      // The profile is being deleted: the list goes with it.
    }
  }
}
