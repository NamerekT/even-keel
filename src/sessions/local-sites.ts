/** Colour codes of a terminal: a dev server prints its port in bold, in the middle of the address. */
export const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g

const LOCAL = /\bhttps?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):(\d{1,5})(?![\d])/gi
/** How many different sites of one text are kept: enough to find a site past Even Keel's own addresses. */
const KEPT = 5

/** The addresses of sites on this computer that a text names, without their paths, each once, the last {@link KEPT}. */
export function localSites(text: string): string[] {
  if (!text.includes('://')) return []
  const found = new Set<string>()
  for (const [site, port] of text.replace(ANSI, '').matchAll(LOCAL)) {
    const number = Number(port)
    if (number < 1 || number > 65535) continue
    const named = site.toLowerCase()
    found.delete(named)
    found.add(named)
  }
  return [...found].slice(-KEPT)
}
