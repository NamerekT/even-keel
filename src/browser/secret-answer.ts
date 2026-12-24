import { SECRET_USE_PATH } from '../secret-requests/exec.js'

/** What the hub says to a tab that is to type a kept secret on an address (BTN-2210, `docs/browser/secrets.md`). */
export type SecretAnswer =
  | { kind: 'value'; value: string }
  /** The secret is there, but nobody has allowed it on this address. */
  | { kind: 'unbound' }
  /** No secret of the name, or not one this session may use. */
  | { kind: 'missing' }
  /** The hub gave no answer that can be used. */
  | { kind: 'away'; why: string }

const HUB_MS = 10_000
const AWAY = 'Even Keel did not answer, so nothing was typed: try again in a minute'

/**
 * Asks the hub for the value over the road of `ek-secret`: the service's own address, or this machine's hooks receiver,
 * which carries the request as one with an answer and keeps nothing of it. Never throws; no error of it is repeated.
 */
export async function askSecret(base: string, key: string | undefined, name: string, origin: string, ms = HUB_MS): Promise<SecretAnswer> {
  if (key === undefined) return { kind: 'away', why: AWAY }
  try {
    const response = await fetch(`${base.replace(/\/+$/, '')}${SECRET_USE_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key, name, origin }),
      redirect: 'error',
      signal: AbortSignal.timeout(ms),
    })
    return secretAnswerOf(response.status, response.ok ? await response.json() : undefined, origin)
  } catch {
    return { kind: 'away', why: AWAY }
  }
}

/** What an answer of `SECRET_USE_PATH` says. */
export function secretAnswerOf(status: number, body: unknown, origin: string): SecretAnswer {
  if (status === 404) return { kind: 'missing' }
  if (status === 409) return { kind: 'unbound' }
  const { value, origin: checked } = (status === 200 ? body : {}) as { value?: unknown; origin?: unknown }
  // A hub of an earlier version gives the value without a look at the address.
  return typeof value === 'string' && value !== '' && checked === origin ? { kind: 'value', value } : { kind: 'away', why: AWAY }
}
