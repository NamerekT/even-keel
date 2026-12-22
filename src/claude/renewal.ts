import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { hasOAuthTokens, readOAuthShape, type OAuthShape } from './oauth.js'

/** The CLI renews from about 5 minutes before the access token expires; twice that, for a call that waits on the lock. */
const DUE_MS = 10 * 60_000
const FAILURES = 5

export interface RenewalWatch {
  dir: string
  key: string
  args: string[]
  log: (line: string) => void
  now?: () => number
  uptimeS?: () => number
}

/**
 * Runs a folder's CLI call and logs what became of the tokens in it (EKR-245). Only for a call that may renew them: the
 * CLI then gets `--debug-file`, the one place that says what a refresh request failed with. The file is deleted at once.
 */
export async function watchRenewal(watch: RenewalWatch, launch: (extra: string[]) => Promise<void>): Promise<void> {
  const { dir, key, args, log, now = Date.now, uptimeS = () => process.uptime() } = watch
  const before = await readOAuthShape(dir)
  const started = now()
  if (before === null || !hasOAuthTokens(before) || before.expiresAt === null || before.expiresAt - started > DUE_MS) return launch([])
  const uptime = Math.round(uptimeS())
  const temp = await mkdtemp(join(tmpdir(), 'even-keel-renewal-')).catch(() => null)
  if (temp === null) return launch([])
  const file = join(temp, 'debug.txt')
  try {
    await launch(['--debug-file', file])
    const failures = refreshFailures(await readFile(file, 'utf8').catch(() => ''))
    const outcome = outcomeOf(before, await readOAuthShape(dir))
    if (outcome === null && failures.length === 0) return
    const expired = started - before.expiresAt
    const access = expired > 0 ? `access expired ${(expired / 3_600_000).toFixed(1)} h before` : 'access still valid'
    log(
      `account: ${key}: tokens ${outcome ?? 'not renewed'} during \`claude ${args.slice(0, 2).join(' ')}\`, started ${uptime} s after the service, ${access}; refresh failures: ${failures.join(', ') || 'none'}`,
    )
  } finally {
    await rm(temp, { recursive: true, force: true }).catch(() => {})
  }
}

function outcomeOf(before: OAuthShape, after: OAuthShape | null): 'emptied' | 'renewed' | null {
  if (after === null) return null
  if (!hasOAuthTokens(after)) return 'emptied'
  return after.expiresAt !== null && after.expiresAt > before.expiresAt! ? 'renewed' : null
}

/** The CLI's own words for each failed refresh request, with anything long enough to be a token cut out. */
export function refreshFailures(debug: string): string[] {
  return [...debug.matchAll(/^(\S+) \[ERROR\] OAuth refresh failed[^:\r\n]*: ([^\r\n]*)/gm)]
    .slice(0, FAILURES)
    .map(([, at, reason]) => `${reason!.replace(/[\w.-]{32,}/g, '…').slice(0, 120)} at ${at}`)
}
