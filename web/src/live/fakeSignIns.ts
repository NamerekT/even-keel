/** The made-up sign-ins of `dev:fake`: a few, `sitesMany` — pages of them, `sitesEmpty` — none, `sitesAway` — the machine is gone. */
import type { SiteRow } from '../../../src/browser/site-book.js'
import { notice, NoticeError } from '../../../src/notice/notice.js'
import { signInWays } from './signIns.js'

const MACHINE = 'laptop'
const DAY = 86_400_000
const WAIT_MS = 400

const row = (site: string, days: number, more: Partial<SiteRow> = {}): SiteRow => ({ site, addresses: [site], openedAt: Date.now() - days * DAY, open: false, ...more })

const FEW: SiteRow[] = [
  row('localhost', 0, { open: true, addresses: ['localhost:4761', 'localhost:4790'] }),
  row('example.com', 0, { addresses: ['shop.example.com', 'mail.example.com'] }),
  row('staging.example', 1),
  row('a-very-long-name-of-a-preview-deployment-that-does-not-fit-in-one-row.example', 2),
  row('127.0.0.1', 6, { addresses: ['127.0.0.1:8080'] }),
  row('example.org', 31),
]

const MANY: SiteRow[] = [...FEW, ...Array.from({ length: 57 - FEW.length }, (_, index) => row(`site-${index + 1}.example`, index + 2))]

const wait = () => new Promise((resolve) => setTimeout(resolve, WAIT_MS))

export function fakeSignIns(mode: string): void {
  let sites = mode === 'sitesEmpty' ? [] : mode === 'sitesMany' ? MANY : FEW
  let kept = mode === 'sitesEmpty' ? [] : ['localhost', 'staging.example']
  signInWays.sites = async () => {
    await wait()
    if (mode === 'sitesAway') throw new NoticeError(notice('browser.sitesOffline', { name: MACHINE }))
    return { machine: MACHINE, sites }
  }
  signInWays.kept = async () => kept
  signInWays.signOut = async (_session, out) => {
    await wait()
    sites = sites.filter(({ site }) => (out === undefined ? kept.includes(site) : !out.includes(site)))
  }
  signInWays.keep = async (_session, site, keep) => {
    kept = keep ? [...kept, site] : kept.filter((each) => each !== site)
  }
}
