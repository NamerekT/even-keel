/** `http` and `https` origins alone; `null` — anything else. */
export function siteOf(url: string): string | null {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.origin : null
  } catch {
    return null
  }
}

/** Where a new window of the page at `from` opens: `popup` — the empty one the hub's page then leads itself (`even-keel-oauth`). */
export function opensIn(url: string, from: string, hub: string): 'window' | 'popup' | 'browser' | 'nowhere' {
  if (url === 'about:blank') return siteOf(from) === hub ? 'popup' : 'nowhere'
  const site = siteOf(url)
  if (site === hub) return 'window'
  return site !== null || url.startsWith('mailto:') ? 'browser' : 'nowhere'
}

/** Whether a link the page follows stays in the window. A page of another site there is a sign-in in front of the hub: it goes on. */
export function staysInWindow(to: string, from: string, hub: string): boolean {
  const site = siteOf(to)
  return site === hub || (site !== null && siteOf(from) !== hub)
}

/**
 * The `User-Agent` of the hub's page and of every site: Chromium's, without Electron's marks and with the app's own name.
 * The name stays for the sites too: Google refuses a sign-in to a browser that hides it (docs/desktop/tabs.md).
 * The hub names the device by it (`deviceNameOf`).
 */
export function appAgent(electrons: string, name: string, version: string): string {
  const own = new RegExp(` ${name.replaceAll(' ', '')}\\S*/\\S+`)
  return `${electrons.replace(/ Electron\/\S+/, '').replace(own, '')} EvenKeel/${version}`
}

const PERMISSIONS = new Set(['notifications', 'media', 'clipboard-read', 'clipboard-sanitized-write', 'fullscreen'])

export const mayUse = (permission: string, from: string, hub: string | null): boolean => hub !== null && siteOf(from) === hub && PERMISSIONS.has(permission)

export interface Strip {
  color: string
  /** The window's own buttons and texts. */
  symbol: string
  dark: boolean
}

const HEX = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i

/** The window's strip under a page of this `theme-color`; `null` — the page names none. */
export function stripOf(color: string | null | undefined): Strip | null {
  const parts = HEX.exec(color ?? '')
  if (parts === null) return null
  const [r = 0, g = 0, b = 0] = parts.slice(1).map((part) => Number.parseInt(part, 16))
  const dark = 0.299 * r + 0.587 * g + 0.114 * b < 128
  return { color: color!, symbol: dark ? '#b3b1a9' : '#4d4b45', dark }
}

/** The page's own backgrounds, `theme-color` of `web/index.html`: the strip before the page has named one. */
export const defaultStrip = (dark: boolean): Strip => stripOf(dark ? '#141413' : '#f4f3ef')!
