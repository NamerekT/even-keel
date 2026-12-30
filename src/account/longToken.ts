import { createHash } from 'node:crypto'
import { readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fail } from '../notice/notice.js'
import type { LongToken, TokenAccountOf } from './model.js'
import { OAUTH_TOKEN_VARIABLE } from './share.js'

/** What Even Keel knows of a folder's long token beside the token itself; kept in the account folder, never in git. */
export const LONG_TOKEN_FILE = 'even-keel-token.json'
/** `claude setup-token` issues a token for a year and the token carries no readable date: counted from the day it was added. */
const VALID_MS = 365 * 24 * 3600_000
const TOKEN = /^sk-ant-oat\d\d-\S{20,}$/

export type { LongToken }

/** The trimmed token of the form `claude setup-token` prints; an API key or anything else is refused. */
export function assertLongToken(token: string): string {
  const value = token.trim()
  if (!TOKEN.test(value)) throw fail('account.tokenInvalid', {})
  return value
}

function readObject(file: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

function tokenIn(dir: string): string | null {
  const env = readObject(join(dir, 'settings.json')).env
  const token = typeof env === 'object' && env !== null ? (env as Record<string, unknown>)[OAUTH_TOKEN_VARIABLE] : undefined
  return typeof token === 'string' && token !== '' ? token : null
}

/** Tells the token the file speaks of from one pasted over it by hand. */
const hashOf = (token: string): string => createHash('sha256').update(token).digest('hex').slice(0, 16)

/** The folder's long token as Even Keel knows it; null — its `settings.json` holds none. */
export function readLongToken(dir: string): LongToken | null {
  const token = tokenIn(dir)
  if (token === null) return null
  const kept = readObject(join(dir, LONG_TOKEN_FILE))
  const account = accountOf(kept.account)
  // A file of an earlier build has no hash: taken as the present token's.
  const replaced = typeof kept.tokenHash === 'string' && kept.tokenHash !== hashOf(token)
  return {
    until: !replaced && typeof kept.until === 'string' ? kept.until : null,
    ...(typeof kept.sameAs === 'string' && kept.sameAs !== '' && { sameAs: kept.sameAs }),
    ...(account !== undefined && { account }),
    ...(!replaced && typeof kept.refusedAt === 'string' && { refusedAt: kept.refusedAt }),
  }
}

/** A hub folder's long token itself, for a machine elsewhere signed in on the same one (BTN-1501); never logged or shown. */
export type HubLongToken = { token: string } & TokenTie

/** The token the folder runs on with whom it was said to be of; null — its `settings.json` holds none. */
export function heldLongToken(dir: string): HubLongToken | null {
  const token = tokenIn(dir)
  const known = token === null ? null : readLongToken(dir)
  if (token === null || known === null) return null
  return { token, ...(known.sameAs !== undefined && { sameAs: known.sameAs }), ...(known.account !== undefined && { account: known.account }) }
}

function accountOf(value: unknown): TokenAccountOf | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { account, email, org } = value as Record<string, unknown>
  if (typeof account !== 'string' || account === '') return undefined
  return { account, email: typeof email === 'string' && email !== '' ? email : null, ...(typeof org === 'string' && org !== '' && { org }) }
}

/** Whose the token is, beside the token: the folder of the same account here, the hub's account it was said to be of. */
export type TokenTie = Pick<LongToken, 'sameAs' | 'account'>

/** The token into the folder's `settings.json`, the rest of the file as it was, and a year from `now` as its last day. */
export function writeLongToken(dir: string, token: string, now: Date, tie: TokenTie = {}): void {
  const file = join(dir, 'settings.json')
  const settings = readObject(file)
  const env = typeof settings.env === 'object' && settings.env !== null ? (settings.env as Record<string, unknown>) : {}
  writeFileSync(file, JSON.stringify({ ...settings, env: { ...env, [OAUTH_TOKEN_VARIABLE]: token } }, null, 2))
  const kept: LongToken = {
    until: new Date(now.getTime() + VALID_MS).toISOString(),
    ...(tie.sameAs !== undefined && { sameAs: tie.sameAs }),
    ...(tie.account !== undefined && { account: tie.account }),
  }
  writeFileSync(join(dir, LONG_TOKEN_FILE), JSON.stringify({ ...kept, tokenHash: hashOf(token) }, null, 2))
}

/** The token and its file out of the folder, the rest of `settings.json` as it was; false — it held none. */
export function dropLongToken(dir: string): boolean {
  if (tokenIn(dir) === null) return false
  const file = join(dir, 'settings.json')
  const { env, ...settings } = readObject(file)
  const { [OAUTH_TOKEN_VARIABLE]: _token, ...rest } = env as Record<string, unknown>
  writeFileSync(file, JSON.stringify({ ...settings, ...(Object.keys(rest).length > 0 && { env: rest }) }, null, 2))
  rmSync(join(dir, LONG_TOKEN_FILE), { force: true })
  return true
}

/**
 * Notes that the provider refused the folder's token at `at`; false — already noted, no token there, or the refusal is
 * not known to be of this token: a session that has not gone on yet still ends on the old one's (BTN-2709). A token
 * pasted by hand is there since its `settings.json` was last written, at the latest.
 */
export function noteTokenRefused(dir: string, at: string): boolean {
  const token = tokenIn(dir)
  const known = readLongToken(dir)
  if (token === null || known === null || known.refusedAt !== undefined) return false
  const since = known.until === null ? Math.floor(statSync(join(dir, 'settings.json')).mtimeMs) : Date.parse(known.until) - VALID_MS
  if (!(Date.parse(at) >= since)) return false
  writeFileSync(join(dir, LONG_TOKEN_FILE), JSON.stringify({ ...known, refusedAt: at, tokenHash: hashOf(token) }, null, 2))
  return true
}

/** The token no longer signs the folder in: refused by the provider, or past its last day. */
export function tokenOver(token: LongToken, now: Date): boolean {
  return token.refusedAt !== undefined || (token.until !== null && Date.parse(token.until) <= now.getTime())
}
