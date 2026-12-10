import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { SessionMcp } from '../agent/contract.js'
import { parseRoute } from '../packages/launch.js'
import { EXEC_ENV, RUN_KEY_ENV } from './exec.js'

/** Whose session the key is: a chain session's task or a project chat. */
export interface RunKeyOwner {
  project: string
  task: string | null
  chat: string | null
}

const PREFIX = 'ek1'

const mac = (secret: string, payload: string): Buffer => createHmac('sha256', secret).update(`${PREFIX}.${payload}`).digest()

/** The hub's secret the keys are signed with, made once and kept in `service_state` (`hubRunKey`). */
export const newRunKeySecret = (): string => randomBytes(32).toString('base64url')

/**
 * A new key for one launch of the owner's session: its own random part each time, signed with the hub's secret, so the
 * hub knows the owner from the key alone, after a restart too, and a machine elsewhere needs nothing but the brief.
 */
export function mintRunKey(secret: string, owner: RunKeyOwner): string {
  const payload = Buffer.from(
    JSON.stringify({ p: owner.project, ...(owner.task === null ? {} : { t: owner.task }), ...(owner.chat === null ? {} : { c: owner.chat }), n: randomBytes(12).toString('base64url') }),
  ).toString('base64url')
  return `${PREFIX}.${payload}.${mac(secret, payload).toString('base64url')}`
}

/** The key's owner; `null` — not a key, or not signed with `secret`. */
export function readRunKey(secret: string, key: string): RunKeyOwner | null {
  const [prefix, payload, signature, ...rest] = key.trim().split('.')
  if (prefix !== PREFIX || payload === undefined || signature === undefined || rest.length > 0) return null
  const given = Buffer.from(signature, 'base64url')
  const expected = mac(secret, payload)
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
  try {
    const { p, t, c } = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<string, unknown>
    if (typeof p !== 'string' || p === '') return null
    const task = typeof t === 'string' ? t : null
    const chat = typeof c === 'string' ? c : null
    return task === null && chat === null ? null : { project: p, task, chat }
  } catch {
    return null
  }
}

/** Where `ek-secret` is in this installation: beside this module, or the built one when the service runs from the sources. */
export const execPath = (): string =>
  fileURLToPath(new URL(import.meta.url.endsWith('.ts') ? '../../dist/src/secret-requests/ek-secret.js' : './ek-secret.js', import.meta.url))

/** The package of Even Keel's marketplace that brings the secrets server. */
export const SECRETS_PACKAGE = 'secrets@even-keel'

const isSecretsRoute = (url: string): boolean => {
  try {
    return parseRoute(new URL(url).pathname)?.name === SECRETS_PACKAGE
  } catch {
    return false
  }
}

/**
 * The launch's variables of `ek-secret` for a session whose servers (the gateway's routes) bring the secrets package;
 * none without it or before the hub's brief named the secret (`undefined`).
 */
export function runKeyEnv(mcp: readonly SessionMcp[] | undefined, owner: RunKeyOwner, secret: string | undefined): Record<string, string> | undefined {
  if (secret === undefined || mcp?.some((server) => isSecretsRoute(server.url)) !== true) return undefined
  return { [RUN_KEY_ENV]: mintRunKey(secret, owner), [EXEC_ENV]: execPath() }
}
