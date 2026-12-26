import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RENEWAL_NEAR_MS } from '../account/network.js'
import { hasOAuthTokens, readOAuthShape, type OAuthShape } from './oauth.js'

const FAILURES = 5

export interface RenewalWatch {
  dir: string
  key: string
  args: string[]
  log: (line: string) => void
  /** Awaited before a call that may renew, while the folder is held (`SteadyHost`); `false` — not now, the call fails. */
  settle?: () => Promise<boolean>
  now?: () => number
  uptimeS?: () => number
}

/**
 * Runs a folder's CLI call and logs what became of the tokens in it (EKR-245). Only for a call that may renew them: the
 * CLI then gets `--debug-file`, the one place that says what a refresh request failed with. The file is deleted at once.
 */
export async function watchRenewal(watch: RenewalWatch, launch: (extra: string[]) => Promise<void>): Promise<void> {
  const { dir, key, args, log, settle, now = Date.now, uptimeS = () => process.uptime() } = watch
  let before = await readOAuthShape(dir)
  if (settle !== undefined && due(before, now()) && renewable(before, now())) {
    const settled = await settle().catch(() => true)
    before = await readOAuthShape(dir)
    if (!settled && due(before, now())) throw new Error('the sign-in is due for renewal and the connection to its host comes and goes, waiting for it to hold')
  }
  const started = now()
  if (!due(before, started)) return launch([])
  const uptime = Math.round(uptimeS())
  const temp = await mkdtemp(join(tmpdir(), 'even-keel-renewal-')).catch(() => null)
  if (temp === null) return launch([])
  const file = join(temp, 'debug.txt')
  try {
    await launch(['--debug-file', file])
    const failures = refreshFailures(await readFile(file, 'utf8').catch(() => ''))
    const after = await readOAuthShape(dir)
    const outcome = outcomeOf(before, after)
    // A renewal whose answer nobody waited for leaves no other trace (EKR-268).
    const unrenewed = before.expiresAt <= started && renewable(before, started) && after !== null
    if (outcome === null && failures.length === 0 && !unrenewed) return
    const expired = started - before.expiresAt
    const access = expired > 0 ? `access expired ${(expired / 3_600_000).toFixed(1)} h before` : 'access still valid'
    log(
      `account: ${key}: tokens ${outcome ?? 'not renewed'} during \`claude ${args.slice(0, 2).join(' ')}\`, started ${uptime} s after the service, ${access}; refresh failures: ${failures.join(', ') || 'none'}`,
    )
  } finally {
    await rm(temp, { recursive: true, force: true }).catch(() => {})
  }
}

type Expiring = OAuthShape & { expiresAt: number }

function due(shape: OAuthShape | null, now: number): shape is Expiring {
  return shape !== null && shape.expiresAt !== null && hasOAuthTokens(shape) && shape.expiresAt - now <= RENEWAL_NEAR_MS
}

/** A sign-in that is over stays expired for good: waiting would slow each call of the folder and save nothing. */
function renewable({ refresh, refreshTokenExpiresAt }: OAuthShape, now: number): boolean {
  return refresh && (refreshTokenExpiresAt === null || refreshTokenExpiresAt > now)
}

function outcomeOf(before: Expiring, after: OAuthShape | null): 'emptied' | 'renewed' | null {
  if (after === null) return null
  if (!hasOAuthTokens(after)) return 'emptied'
  return after.expiresAt !== null && after.expiresAt > before.expiresAt ? 'renewed' : null
}

/** The CLI's own words for each failed refresh request, with anything long enough to be a token cut out. */
export function refreshFailures(debug: string): string[] {
  return [...debug.matchAll(/^(\S+) \[ERROR\] OAuth refresh failed[^:\r\n]*: ([^\r\n]*)/gm)]
    .slice(0, FAILURES)
    .map(([, at, reason]) => `${reason!.replace(/[\w.-]{32,}/g, '…').slice(0, 120)} at ${at}`)
}
