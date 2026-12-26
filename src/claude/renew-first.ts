import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { keychainService, type KeychainCredentials } from '../account/keychain.js'
import { API_KEY_VARIABLE, OAUTH_TOKEN_VARIABLE } from '../account/share.js'
import { parseOAuthShape, readOAuthShape } from './oauth.js'

/** The CLI renews a sign-in from this long before its access token expires (`docs/accounts/folders.md`). */
const CLI_RENEWS_MS = 5 * 60_000
/** For a command's own start: it reads the token a little after it was looked at here. */
const START_MARGIN_MS = 15_000

/** The call a sign-in is renewed with: it waits for the renewal's answer, and may be repeated as often as needed. */
export const RENEW_ARGS = ['auth', 'status', '--json']

export const NOT_RENEWED = 'the sign-in is due for renewal and was not renewed'

/** Variables under which the CLI does not use the folder's own sign-in, so it has nothing to renew. */
const OTHER_CREDENTIALS = [OAUTH_TOKEN_VARIABLE, API_KEY_VARIABLE, 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY']

/**
 * Keeps the commands that end without waiting for a renewal's answer away from a sign-in due for one (EKR-268):
 * `claude agents` after ~50 ms and `claude --bg` on a live daemon after ~2 s. The server has replaced the refresh token
 * by then, the new one is never written, and the next call clears the sign-in.
 */
export class RenewFirst {
  constructor(private readonly keychain: KeychainCredentials | null) {}

  /** How long the access token of a sign-in the CLI would renew has left (negative — expired); null — not to be renewed. */
  async due(dir: string, env: NodeJS.ProcessEnv): Promise<number | null> {
    const text = this.keychain === null ? undefined : this.keychain.read(keychainService(env.CLAUDE_CONFIG_DIR))
    const shape = (await readOAuthShape(dir)) ?? (text === undefined ? null : parseOAuthShape(text, 0))
    if (shape === null || !shape.refresh || shape.expiresAt === null) return null
    const now = Date.now()
    if (shape.refreshTokenExpiresAt !== null && shape.refreshTokenExpiresAt <= now) return null
    const left = shape.expiresAt - now
    if (left > CLI_RENEWS_MS + START_MARGIN_MS || (await usesOtherCredentials(dir, env))) return null
    return left
  }

  /** Runs `renew` when the sign-in is due, then throws if it still is: the caller must not run its command. */
  async before(dir: string, env: NodeJS.ProcessEnv, renew: () => Promise<unknown>): Promise<void> {
    const left = await this.due(dir, env)
    if (left === null) return
    // Just outside the CLI's window the renewing call would leave the token as it is.
    if (left > CLI_RENEWS_MS) await delay(left - CLI_RENEWS_MS)
    await renew()
    this.keychain?.forget()
    if ((await this.due(dir, env)) !== null) throw new Error(NOT_RENEWED)
  }
}

/** Whether the folder's calls go on a long-lived token, a key or a cloud provider. */
export async function usesOtherCredentials(dir: string, env: NodeJS.ProcessEnv): Promise<boolean> {
  const settings = await readFile(join(dir, 'settings.json'), 'utf8').then(
    (text) => JSON.parse(text) as { env?: Record<string, unknown>; apiKeyHelper?: unknown } | null,
  ).catch(() => null)
  return !!settings?.apiKeyHelper || OTHER_CREDENTIALS.some((name) => !!(settings?.env?.[name] ?? env[name]))
}
