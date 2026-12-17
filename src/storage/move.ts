import { readFileSync, writeFileSync } from 'node:fs'
import { fail, type Notice } from '../notice/notice.js'
import { removeEnv, upsertEnv } from '../packages/keys.js'
import { STATE_DB } from '../secrets/catalog.js'
import type { BlockedStateDbChange, StateDbFields, StateDbForm } from './move-model.js'
import { DEFAULT_DB_USER, stateDbSettings, type ServerSettings } from './postgres-client.js'

// The page's form of the state database's Postgres and the move into it at the next start (BTN-2163).
// `docs/storage/postgres.md`.

/** The form's fields from `EVEN_KEEL_DB_*`. */
export function stateDbFields(env: NodeJS.ProcessEnv): StateDbFields {
  const port = Number(env.EVEN_KEEL_DB_PORT || 5432)
  return {
    host: env.EVEN_KEEL_DB_HOST?.trim() ?? '',
    port: Number.isInteger(port) ? port : 5432,
    name: env.EVEN_KEEL_DB_NAME ?? '',
    user: env.EVEN_KEEL_DB_USER || DEFAULT_DB_USER,
    passwordSet: Boolean(env.EVEN_KEEL_DB_PASSWORD),
  }
}

/** The form out of a request's body. */
export function formOf(body: unknown): StateDbForm {
  const value = (body ?? {}) as Record<string, unknown>
  const text = (field: keyof StateDbForm) => {
    if (typeof value[field] !== 'string') throw fail('request.required', { field })
    return value[field]
  }
  const port = Number(value.port)
  if (!Number.isInteger(port)) throw fail('request.required', { field: 'port' })
  return { host: text('host'), port, name: text('name'), user: text('user'), password: text('password') }
}

/** The body of the blocked page's `POST /api/storage`. */
export function blockedChangeOf(body: Record<string, unknown>): BlockedStateDbChange {
  if (body.mode === 'local') return { mode: 'local' }
  if (body.mode === 'server') return { mode: 'server', server: formOf(body.server) }
  throw fail('request.required', { field: 'mode' })
}

/** The variables the form sets, all five; an empty password keeps the one in `env`. */
export function stateDbValues(form: StateDbForm, env: NodeJS.ProcessEnv): Record<string, string> {
  const values: Record<(typeof STATE_DB)[number], string> = {
    EVEN_KEEL_DB_HOST: form.host.trim(),
    EVEN_KEEL_DB_PORT: String(form.port),
    EVEN_KEEL_DB_NAME: form.name.trim(),
    EVEN_KEEL_DB_USER: form.user.trim() || DEFAULT_DB_USER,
    EVEN_KEEL_DB_PASSWORD: form.password || env.EVEN_KEEL_DB_PASSWORD || '',
  }
  if (values.EVEN_KEEL_DB_HOST === '') throw fail('storage.serverSettings', { names: 'EVEN_KEEL_DB_HOST' })
  stateDbSettings(values)
  return values
}

/** The settings the form's variables give. */
export const formSettings = (values: Record<string, string>): ServerSettings => stateDbSettings(values)!

/** `null` for each variable: back to the database in the folder. */
export const noStateDb = (): Record<string, null> => Object.fromEntries(STATE_DB.map((name) => [name, null]))

/**
 * Writes the variables into `.env` and into this process's environment, for a start that runs no service yet: the
 * service itself writes through `Secrets`. `null` removes one.
 */
export function writeEnvValues(file: string, env: NodeJS.ProcessEnv, values: Record<string, string | null>): void {
  let text = ''
  try {
    text = readFileSync(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  const after = Object.entries(values).reduce((next, [name, value]) => (value === null ? removeEnv(next, name) : upsertEnv(next, name, value)), text)
  if (after !== text) writeFileSync(file, after)
  for (const [name, value] of Object.entries(values)) {
    if (value === null) delete env[name]
    else env[name] = value
  }
}

let outcome: Notice | null = null

/** The start moved the state, or failed to and went back to the folder: the service's event log tells it once. */
export function noteMove(told: Notice): void {
  outcome = told
}

export function takeMoveOutcome(): Notice | null {
  const told = outcome
  outcome = null
  return told
}
