import { createHmac, randomBytes } from 'node:crypto'

/**
 * The fingerprint of an account folder's API key or token (EKR-159): HMAC-SHA256 of the key on the hub's salt, so the
 * hub and its machines tell the same key apart from another without the key leaving its folder
 * (`docs/machines/machine-side.md`, "A key's fingerprint").
 */
export const keyPrint = (salt: string, key: string): string => createHmac('sha256', salt).update(key.trim()).digest('base64url')

/** A new salt of a hub's fingerprints. */
export const newKeySalt = (): string => randomBytes(32).toString('base64url')
