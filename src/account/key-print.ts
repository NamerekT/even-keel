import { createHmac, randomBytes } from 'node:crypto'
import { keyProvider } from './homes.js'
import type { HeldKey, KeyKind } from './model.js'

/**
 * The fingerprint of an account folder's API key or token (EKR-159): HMAC-SHA256 of the key on the hub's salt, so the
 * hub and its machines tell the same key apart from another without the key leaving its folder
 * (`docs/machines/machine-side.md`, "A key's fingerprint").
 */
export const keyPrint = (salt: string, key: string): string => createHmac('sha256', salt).update(key.trim()).digest('base64url')

/** A new salt of a hub's fingerprints. */
export const newKeySalt = (): string => randomBytes(32).toString('base64url')

/**
 * The key a folder holds itself as the page may name it (EKR-155): whose it is, its last four characters and, on the
 * hub's `salt`, its fingerprint; no salt known yet — no print.
 */
export function heldKeyOf(agent: string, key: string, console: 'opencode-go' | 'opencode' | null, salt: string | undefined): HeldKey {
  const kind: KeyKind = console ?? keyProvider(agent, key)
  const trimmed = key.trim()
  return { kind, tail: trimmed.slice(-4), ...(salt !== undefined && { print: keyPrint(salt, trimmed) }) }
}
