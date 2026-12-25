/** Sites as the settings and a consent card name them; the page reads it too, so nothing of Node here. */

/** The project's own sites and the ones a person let it open (`docs/browser/consent.md`). */
export interface SiteRules {
  own: readonly string[]
  allowed: readonly string[]
}

export const parsed = (raw: string): URL | undefined => (URL.canParse(raw) ? new URL(raw) : undefined)

/** An origin of the web written as the browser writes it, scheme and port with it: what a kept secret is bound to. */
export const isWebOrigin = (raw: unknown): raw is string => typeof raw === 'string' && /^https?:\/\//.test(raw) && parsed(raw)?.origin === raw

/** The host as names are compared: no brackets, no dot at the end, an IPv4 address written as IPv6 as itself. */
export function hostOf(url: URL): string {
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase()
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(host)
  if (mapped === null) return host
  const [high, low] = [parseInt(mapped[1]!, 16), parseInt(mapped[2]!, 16)]
  return [high >> 8, high & 255, low >> 8, low & 255].join('.')
}

/** The site of an address as the card and the settings name it: the host without `www.`, a port only where it is not the usual one. */
export function siteOf(raw: string): string {
  const url = parsed(raw)
  if (url === undefined || url.hostname === '') return raw
  const host = hostOf(url).replace(/^www\./, '')
  return `${host.includes(':') ? `[${host}]` : host}${url.port === '' ? '' : `:${url.port}`}`
}

/** A site a person wrote, as a name or a whole address; `undefined` — it names none. */
export function siteEntry(text: string): string | undefined {
  const written = text.trim()
  if (written === '' || /\s/.test(written)) return undefined
  const url = parsed(/^[a-z][a-z0-9+.-]*:\/\//i.test(written) ? written : `http://${written}`)
  if (url === undefined || (url.protocol !== 'http:' && url.protocol !== 'https:') || !/^[\p{L}\p{N}.:_-]+$/u.test(hostOf(url))) return undefined
  return siteOf(url.href)
}

/** Whether one of the sites is the address's own or the one it is under: `example.com` covers `docs.example.com`, never `notexample.com`. */
export const covers = (sites: readonly string[], raw: string): boolean => coversSite(sites, siteOf(raw))

/** The same for a site already named, as a card has it. */
export const coversSite = (sites: readonly string[], site: string): boolean => sites.some((each) => site === each || site.endsWith(`.${each}`))
