import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { AccountHome } from '../account/homes.js'
import { resetsOfList, type LimitReset, type LimitResets, type ResetSpan } from '../limits/resets.js'

/** What Claude Code's `/limit-reset` reads its list from; `claude -p /usage` never asks for it (`docs/sessions/resets.md`). */
export const CLAUDE_RESETS_URL = 'https://api.anthropic.com/api/oauth/usage?cedar_ember=1&skip_spend=1'
/** After any answer without a list: the address shares its request limit with the `/usage` poll, which must not suffer. */
export const ASK_AGAIN_MS = 60 * 60_000

type Reading = { kind: 'read'; resets: LimitResets } | { kind: 'none'; why: string }

/**
 * The reset grants of the opt-in `cedar_ember` block. `none` — the block is missing, has another shape, or the server
 * does not give it to this client (`eligible: false`): not known, which is not zero. A grant not started, paused, spent
 * or past its end is left out; one with several resets is that many of the list.
 */
export function claudeResetsOf(body: unknown, at: string): Reading {
  const block = isRecord(body) ? body.cedar_ember : undefined
  if (!isRecord(block)) return { kind: 'none', why: 'no reset block in the answer' }
  if (block.eligible !== true) return { kind: 'none', why: `not given: ${typeof block.ineligible_reason === 'string' ? block.ineligible_reason.slice(0, 40) : 'no reason'}` }
  if (!Array.isArray(block.grants)) return { kind: 'none', why: 'no list of resets in the block' }
  const now = Date.parse(at)
  const list = block.grants.flatMap((grant): LimitReset[] => {
    if (!isRecord(grant) || typeof grant.resets_left !== 'number' || !Number.isInteger(grant.resets_left) || grant.resets_left < 1) return []
    if (grant.paused === true || (dateOf(grant.starts_at) ?? 0) > now) return []
    const end = dateOf(grant.ends_at)
    if (end !== undefined && end <= now) return []
    const reset = { clears: clearsOf(grant.clears), expiresAt: end === undefined ? null : new Date(end).toISOString() }
    return Array.from({ length: Math.min(grant.resets_left, 50) }, () => reset)
  })
  return { kind: 'read', resets: resetsOfList(list, at) }
}

/** `seven_day_overage_included` is the Fable week; a newer id with the model's name reads the same. */
function clearsOf(raw: unknown): ResetSpan[] {
  if (!Array.isArray(raw)) return []
  const spans = raw.flatMap((id): ResetSpan[] =>
    id === 'five_hour' ? ['fiveHour'] : id === 'seven_day' ? ['sevenDay'] : typeof id === 'string' && /overage_included|fable/.test(id) ? ['model'] : [])
  return [...new Set(spans)]
}

/**
 * Reads the resets of Claude accounts, after their `/usage` poll and with the account's own sign-in. Every failure is
 * silent for the page: the reading is absent, and the log gets one line when an account's outcome changes. It never
 * renews a token and never spends a reset. A sign-in in macOS's Keychain is not read: no resets there. `enabled`, read
 * at each poll, is the user's consent to the name it asks under (`claudeResets`, BTN-2386): without it nothing is sent.
 */
export class ClaudeResets {
  private readonly pausedUntil = new Map<string, number>()
  private readonly outcome = new Map<string, string>()

  constructor(private readonly options: { timeoutMs: number; log: (line: string) => void; enabled: () => boolean; version: () => Promise<string | null>; fetchImpl?: typeof fetch }) {}

  async read(home: Pick<AccountHome, 'key' | 'dir'>, at: string): Promise<LimitResets | undefined> {
    const now = Date.parse(at)
    if (!this.options.enabled() || (this.pausedUntil.get(home.key) ?? 0) > now) return undefined
    const token = await accessToken(home.dir, now)
    if (token === undefined) return undefined
    const reading = await this.ask(token, at)
    const outcome = reading.kind === 'read' ? 'read' : reading.why
    const before = this.outcome.get(home.key)
    if (outcome !== before && (before !== undefined || reading.kind === 'none')) {
      this.options.log(reading.kind === 'read' ? `limits: the resets of ${home.key} are read again` : `limits: the resets of ${home.key} are not read: ${outcome}`)
    }
    this.outcome.set(home.key, outcome)
    if (reading.kind === 'read') return reading.resets
    this.pausedUntil.set(home.key, now + ASK_AGAIN_MS)
    return undefined
  }

  /**
   * Under the name of the Claude Code the account runs on: any other client is answered `eligible: false, "surface"`.
   * The maintainer's decision, with what else was tried: `docs/sessions/resets.md`.
   */
  private async ask(token: string, at: string): Promise<Reading> {
    try {
      const version = await this.options.version()
      if (version === null) return { kind: 'none', why: 'the version of Claude Code is not known' }
      const headers = { authorization: `Bearer ${token}`, accept: 'application/json', 'anthropic-beta': 'oauth-2025-04-20', 'user-agent': `claude-cli/${version} (external, cli)` }
      const response = await (this.options.fetchImpl ?? fetch)(CLAUDE_RESETS_URL, { headers, signal: AbortSignal.timeout(this.options.timeoutMs) })
      if (!response.ok) return { kind: 'none', why: `the server answered ${response.status}` }
      return claudeResetsOf(await response.json(), at)
    } catch {
      return { kind: 'none', why: 'the request failed' }
    }
  }
}

async function accessToken(dir: string, now: number): Promise<string | undefined> {
  try {
    const value: unknown = JSON.parse(await readFile(join(dir, '.credentials.json'), 'utf8'))
    const oauth = isRecord(value) ? value.claudeAiOauth : undefined
    if (!isRecord(oauth) || typeof oauth.accessToken !== 'string' || oauth.accessToken === '') return undefined
    return typeof oauth.expiresAt === 'number' && oauth.expiresAt <= now ? undefined : oauth.accessToken
  } catch {
    return undefined
  }
}

function dateOf(value: unknown): number | undefined {
  const time = typeof value === 'string' ? Date.parse(value) : Number.NaN
  return Number.isNaN(time) ? undefined : time
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
