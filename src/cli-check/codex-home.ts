/**
 * The `CODEX_HOME` of the CLI check's own (BTN-2489). At each start Codex downloads every plugin the folder's
 * `config.toml` names, the disabled ones too, so a check in the person's folder left their plugins, half-cloned ones
 * and the check's rollouts there. Only the sign-in is borrowed.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AccountHome } from '../account/homes.js'

const AUTH_FILE = 'auth.json'

/**
 * The sign-in of `from` as a copy may hold it: without the refresh token, which is spent on use, so a copy that renewed
 * it would sign the person out. Dated now, or Codex renews an older one at its start.
 */
function borrowedSignIn(from: AccountHome, now: number): string {
  let auth: { tokens?: Record<string, unknown> }
  try {
    auth = JSON.parse(readFileSync(join(from.dir, AUTH_FILE), 'utf8')) as typeof auth
  } catch (error) {
    throw new Error(`no readable ${AUTH_FILE} in ${from.dir}: the check borrows the sign-in from that file, one kept in the OS keyring cannot be borrowed`, { cause: error })
  }
  if (typeof auth.tokens !== 'object' || auth.tokens === null) return JSON.stringify(auth)
  return JSON.stringify({ ...auth, tokens: { ...auth.tokens, refresh_token: '' }, last_refresh: new Date(now).toISOString() })
}

/**
 * Makes `dir` anew. On Windows the sandbox is the unelevated one whatever the person's is: the elevated one is set up
 * once per folder and asks for an administrator.
 */
export function makeCodexCheckHome(from: AccountHome, dir: string, platform: NodeJS.Platform = process.platform, now = Date.now()): AccountHome {
  removeCodexCheckHome(dir)
  const signIn = borrowedSignIn(from, now)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, AUTH_FILE), signIn, { mode: 0o600 })
  const sandbox = platform === 'win32' ? '\n[windows]\nsandbox = "unelevated"\n' : ''
  writeFileSync(join(dir, 'config.toml'), `cli_auth_credentials_store = "file"\n${sandbox}`)
  return { ...from, dir, global: false }
}

/** The sign-in goes first: a process of the CLI's still holding another file must not keep it on the disk. */
export function removeCodexCheckHome(dir: string): void {
  rmSync(join(dir, AUTH_FILE), { force: true })
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
}
