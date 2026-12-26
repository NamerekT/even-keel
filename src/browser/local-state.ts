import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const FILE = 'Local State'
/** Later than any password was changed: Chromium counts microseconds, in a string. */
const NEVER = '9000000000000000000'

/**
 * On Windows the whole Chromium tries, once a profile, whether the user's password is blank, by a sign-in with a blank
 * one. Each is a failed logon, and a few in a row lock the account (seen 2026-10-18, `docs/web/screenshots.md`). A profile
 * that says it was tried already is left alone.
 */
export function settleOsPassword(profile: string): void {
  const file = join(profile, FILE)
  const state = readState(file)
  const known = state.password_manager
  const passwords = typeof known === 'object' && known !== null ? (known as Record<string, unknown>) : {}
  if (Number(passwords.os_password_last_changed ?? 0) > 0) return
  mkdirSync(profile, { recursive: true, mode: 0o700 })
  writeFileSync(file, JSON.stringify({ ...state, password_manager: { ...passwords, os_password_blank: false, os_password_last_changed: NEVER } }), { mode: 0o600 })
}

function readState(file: string): Record<string, unknown> {
  if (!existsSync(file)) return {}
  try {
    const found = JSON.parse(readFileSync(file, 'utf8')) as unknown
    return typeof found === 'object' && found !== null && !Array.isArray(found) ? (found as Record<string, unknown>) : {}
  } catch {
    // Chromium starts such a file anew as well.
    return {}
  }
}
