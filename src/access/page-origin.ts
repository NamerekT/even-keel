// Apart from `origins.ts`, which the page's code imports too: this needs `node:*`.
import { isIP } from 'node:net'
import { localUrlOf } from '../listen.js'
import { bareName, externalOrigin } from './origins.js'
import type { KnownOrigin } from './view.js'

/** The kinds of an address, the best first: a name with HTTPS holds wherever the machine is, an IP over HTTP the least. */
const rankOf = ({ protocol, hostname }: URL): number => (protocol === 'https:' ? 0 : 2) + (isIP(bareName(hostname)) === 0 ? 0 : 1)

/**
 * The page's address for the desktop app on a machine's computer (BTN-2377): the best of the outside ones the guard
 * still takes (`hosts`), else `EVEN_KEEL_HOST` where it names an address; `null` — only loopback is known. Of equals
 * the one of the last day: by the time itself two devices would turn it back and forth, and the brief with it.
 */
export function pageOriginOf(known: readonly KnownOrigin[], hosts: ReadonlySet<string>, listen: { host: string; port: number }): string | null {
  const [best] = known
    .map(({ origin, seenAt }) => ({ origin, url: new URL(origin), day: seenAt.slice(0, 10) }))
    .filter(({ url }) => hosts.has(bareName(url.hostname)))
    .sort((a, b) => rankOf(a.url) - rankOf(b.url) || b.day.localeCompare(a.day) || a.origin.localeCompare(b.origin))
  return best?.origin ?? externalOrigin(localUrlOf(listen)) ?? null
}
