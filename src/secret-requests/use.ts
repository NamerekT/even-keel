import { isWebOrigin } from '../browser/sites.js'
import type { KeptSecrets } from './store.js'
import { readRunKey, type RunKeyOwner } from './run-key.js'

/** The answer of `SECRET_USE_PATH`: `{value}` with 200, or `{error}` in English, which `ek-secret` prints. */
export interface SecretUse {
  status: number
  body: { value: string; origin?: string } | { error: string }
}

export interface SecretUseDeps {
  /** The hub's secret the launch keys are signed with (`hubRunKey`). */
  secret: string
  kept: Pick<KeptSecrets, 'valueFor' | 'allowedOn'>
  /** A secret was handed to `owner`'s session, to type on `origin` where there is one: the log names it, never its value. */
  used(owner: RunKeyOwner, name: string, origin?: string): void
}

const NAME = /^[A-Za-z0-9._-]{1,64}$/

const refused = (status: number, error: string): SecretUse => ({ status, body: { error } })

/**
 * The hub's answer to `ek-secret` (BTN-2077, `docs/sessions/secrets.md`, "In a command"): the value of `name` the
 * session of the launch key `key` may use — given to its task or chat, or kept for its project. Asked through the
 * machine's hooks receiver from a machine elsewhere, as any route of the hooks. A session's browser (BTN-2210,
 * `docs/browser/secrets.md`) asks with the `origin` it is to type on, and gets the value only where a person allowed it.
 */
export async function useSecret(deps: SecretUseDeps, body: unknown): Promise<SecretUse> {
  const { key, name, origin } = (body ?? {}) as { key?: unknown; name?: unknown; origin?: unknown }
  if (typeof key !== 'string' || typeof name !== 'string' || !NAME.test(name)) return refused(400, 'a launch key and a secret name are needed')
  if (origin !== undefined && !isWebOrigin(origin)) return refused(400, 'origin must be an origin of the web')
  const owner = readRunKey(deps.secret, key)
  if (owner === null) return refused(403, 'the launch key is not one Even Keel gave')
  const value = await deps.kept.valueFor(owner, name)
  if (value === undefined) return refused(404, "it was not given to this session: ask for it with the tool secret_request first (a package's key goes only to its package's server)")
  if (origin === undefined) {
    deps.used(owner, name)
    return { status: 200, body: { value } }
  }
  if (!deps.kept.allowedOn(owner.project, name, origin)) return refused(409, 'nobody has allowed this secret on this address')
  deps.used(owner, name, origin)
  return { status: 200, body: { value, origin } }
}
