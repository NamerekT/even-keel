import { lookup } from 'node:dns/promises'
import { BlockList, isIP } from 'node:net'
import { hostname, networkInterfaces } from 'node:os'
import { covers, hostOf, parsed, type SiteRules } from './sites.js'

/** Where an address is: `free` — this machine's own dev servers and the project's sites; `foreign` — a person says yes first; `closed` — nobody opens it here. */
export type Place = 'free' | 'foreign' | 'closed'

export interface AddressesDeps {
  /** The ports Even Keel listens on here: its page, the gateway, the machines' link. */
  ports: () => readonly number[]
  /** Even Keel's addresses elsewhere: the hub of a machine, the page behind a proxy. */
  urls: () => readonly string[]
  /** The addresses of a name; the system's own by default (tests). */
  resolve?: (host: string) => Promise<string[]>
  now?: () => number
}

const RESOLVE_MS = 2_000
const KEPT_MS = 60_000
const METADATA_NAMES = new Set(['metadata.google.internal', 'metadata.goog', 'metadata'])

const metadata = new BlockList()
metadata.addSubnet('169.254.0.0', 16, 'ipv4')
for (const each of ['100.100.100.200', '168.63.129.16', '192.0.0.192']) metadata.addAddress(each, 'ipv4')
metadata.addAddress('fd00:ec2::254', 'ipv6')

const loopback = new BlockList()
loopback.addSubnet('127.0.0.0', 8, 'ipv4')
loopback.addAddress('0.0.0.0', 'ipv4')
loopback.addAddress('::1', 'ipv6')
loopback.addAddress('::', 'ipv6')

const within = (list: BlockList, ip: string): boolean => isIP(ip) !== 0 && list.check(ip, isIP(ip) === 6 ? 'ipv6' : 'ipv4')

const portOf = (url: URL): number => (url.port !== '' ? Number(url.port) : url.protocol === 'https:' || url.protocol === 'wss:' ? 443 : 80)
const isLoopbackName = (host: string): boolean => host === 'localhost' || host.endsWith('.localhost')
const isLoopback = (host: string): boolean => isLoopbackName(host) || within(loopback, host)
/** An address of this machine that only it reaches. */
export const isLoopbackAddress = (url: URL): boolean => isLoopback(hostOf(url))

const thisHost = (): Set<string> => new Set(Object.values(networkInterfaces()).flatMap((each) => (each ?? []).map(({ address }) => address.replace(/%.*$/, '').toLowerCase())))

/** Which addresses a session's browser may reach by itself (BTN-2209, `docs/browser/consent.md`). */
export class Addresses {
  private readonly names = new Map<string, { at: number; found: Promise<string[]> }>()

  constructor(private readonly deps: AddressesDeps) {}

  async placeOf(raw: string, rules: SiteRules): Promise<Place> {
    const url = parsed(raw)
    if (url === undefined || url.protocol === 'file:') return 'closed'
    // A page with no host of its own: `about:blank`, `blob:` and `data:` of the page that made it.
    if (url.hostname === '') return 'free'
    if (await this.closed(url)) return 'closed'
    return isLoopback(hostOf(url)) || covers(rules.own, raw) ? 'free' : 'foreign'
  }

  /** Even Keel itself under any name of this machine or of the hub, and the metadata of a cloud. */
  private async closed(url: URL): Promise<boolean> {
    const host = hostOf(url)
    if (METADATA_NAMES.has(host)) return true
    const port = portOf(url)
    const mine = this.deps.ports().includes(port)
    if (mine && (isLoopback(host) || host === hostname().toLowerCase())) return true
    const elsewhere = this.deps.urls().flatMap((each) => parsed(each) ?? []).filter((each) => portOf(each) === port)
    if (elsewhere.some((each) => hostOf(each) === host)) return true
    if (isLoopback(host)) return false
    const ips = await this.ipsOf(host)
    if (ips.some((ip) => within(metadata, ip))) return true
    if (mine) {
      const own = thisHost()
      if (ips.some((ip) => within(loopback, ip) || own.has(ip))) return true
    }
    for (const each of elsewhere) if ((await this.ipsOf(hostOf(each))).some((ip) => ips.includes(ip))) return true
    return false
  }

  /** The addresses of a host, kept for a minute; none for a name that is not found, which the browser does not open either. */
  private ipsOf(host: string): Promise<string[]> {
    if (isIP(host) !== 0) return Promise.resolve([host])
    const now = this.deps.now?.() ?? Date.now()
    const known = this.names.get(host)
    if (known !== undefined && now - known.at < KEPT_MS) return known.found
    for (const [name, { at }] of this.names) if (now - at >= KEPT_MS) this.names.delete(name)
    const resolve = this.deps.resolve ?? (async (name: string) => (await lookup(name, { all: true })).map(({ address }) => address))
    let timer: NodeJS.Timeout | undefined
    const late = new Promise<string[]>((done) => (timer = setTimeout(() => done([]), RESOLVE_MS)))
    const found = Promise.race([resolve(host).catch(() => []), late]).finally(() => clearTimeout(timer))
    this.names.set(host, { at: now, found })
    return found
  }
}
